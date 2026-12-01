import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import { HttpApi, HttpMethod } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpIamAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { CfnGuardrail, CfnGuardrailVersion } from "aws-cdk-lib/aws-bedrock";
import { Alarm, ComparisonOperator, TreatMissingData } from "aws-cdk-lib/aws-cloudwatch";
import { SnsAction } from "aws-cdk-lib/aws-cloudwatch-actions";
import { AttributeType, BillingMode, Table, TableEncryption } from "aws-cdk-lib/aws-dynamodb";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { Architecture, Runtime, Tracing } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction, type NodejsFunctionProps } from "aws-cdk-lib/aws-lambda-nodejs";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { BlockPublicAccess, Bucket, BucketEncryption } from "aws-cdk-lib/aws-s3";
import { BucketDeployment, Source } from "aws-cdk-lib/aws-s3-deployment";
import { Topic } from "aws-cdk-lib/aws-sns";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import { Choice, Condition, DefinitionBody, IntegrationPattern, JsonPath, LogLevel, StateMachine, TaskInput, Timeout } from "aws-cdk-lib/aws-stepfunctions";
import { LambdaInvoke } from "aws-cdk-lib/aws-stepfunctions-tasks";
import type { Construct } from "constructs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export interface ExceptionsAgentProps extends StackProps {
  modelId: string;
  bedrockRegion?: string;
  knowledgeBaseId?: string;
  notifyEmail?: string;
  priceInputPerMTok?: string;
  priceOutputPerMTok?: string;
}

export class ExceptionsAgentStack extends Stack {
  constructor(scope: Construct, id: string, props: ExceptionsAgentProps) {
    super(scope, id, props);

    const table = new Table(this, "Cases", {
      partitionKey: { name: "exceptionId", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      encryption: TableEncryption.AWS_MANAGED,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: RemovalPolicy.DESTROY, // demo stack; use RETAIN for anything real
    });

    const topic = new Topic(this, "ApprovalRequests", { displayName: "PayIntel payment exceptions awaiting approval" });
    if (props.notifyEmail) topic.addSubscription(new EmailSubscription(props.notifyEmail));

    // Runbooks bucket: the data source for an optional Bedrock Knowledge Base (see README).
    const runbookBucket = new Bucket(this, "Runbooks", {
      encryption: BucketEncryption.S3_MANAGED,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    new BucketDeployment(this, "RunbookUpload", { sources: [Source.asset(path.join(ROOT, "runbooks"))], destinationBucket: runbookBucket });

    // Bedrock guardrail: second line of PII protection and prompt-attack filtering on the model call.
    const guardrail = new CfnGuardrail(this, "Guardrail", {
      name: `${this.stackName}-guardrail`,
      description: "PII anonymisation and prompt-attack filter for payment exception triage",
      blockedInputMessaging: "This request was blocked by the payment-exception guardrail.",
      blockedOutputsMessaging: "This response was blocked by the payment-exception guardrail.",
      sensitiveInformationPolicyConfig: {
        piiEntitiesConfig: [
          { type: "EMAIL", action: "ANONYMIZE" },
          { type: "PHONE", action: "ANONYMIZE" },
          { type: "NAME", action: "ANONYMIZE" },
          { type: "INTERNATIONAL_BANK_ACCOUNT_NUMBER", action: "ANONYMIZE" },
          { type: "CREDIT_DEBIT_CARD_NUMBER", action: "BLOCK" },
        ],
      },
      contentPolicyConfig: {
        filtersConfig: [{ type: "PROMPT_ATTACK", inputStrength: "HIGH", outputStrength: "NONE" }],
      },
    });
    const guardrailVersion = new CfnGuardrailVersion(this, "GuardrailVersion", { guardrailIdentifier: guardrail.attrGuardrailId });

    const common: NodejsFunctionProps = {
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 512,
      tracing: Tracing.ACTIVE,
      depsLockFilePath: path.join(ROOT, "package-lock.json"),
      projectRoot: ROOT,
      environment: {
        TABLE_NAME: table.tableName,
        NODE_OPTIONS: "--enable-source-maps",
      },
      bundling: { target: "node22", sourceMap: true },
    };

    const worker = new NodejsFunction(this, "Worker", {
      ...common,
      entry: path.join(ROOT, "src/handlers/worker.ts"),
      timeout: Duration.seconds(60),
      logGroup: new LogGroup(this, "WorkerLogs", { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
      environment: {
        ...common.environment,
        TOPIC_ARN: topic.topicArn,
        MODEL_ID: props.modelId,
        BEDROCK_REGION: props.bedrockRegion ?? this.region,
        KNOWLEDGE_BASE_ID: props.knowledgeBaseId ?? "",
        GUARDRAIL_ID: guardrail.attrGuardrailId,
        GUARDRAIL_VERSION: guardrailVersion.attrVersion,
        PRICE_INPUT_PER_MTOK: props.priceInputPerMTok ?? "0",
        PRICE_OUTPUT_PER_MTOK: props.priceOutputPerMTok ?? "0",
        RUNBOOK_DIR: "/var/task/runbooks",
      },
      bundling: {
        ...common.bundling,
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          afterBundling: (inputDir: string, outputDir: string) => [`cp -r "${inputDir}/runbooks" "${outputDir}/runbooks"`],
        },
      },
    });
    table.grantReadWriteData(worker);
    topic.grantPublish(worker);
    worker.addToRolePolicy(
      new PolicyStatement({
        actions: ["bedrock:InvokeModel"],
        resources: ["arn:aws:bedrock:*::foundation-model/*", `arn:aws:bedrock:*:${this.account}:inference-profile/*`],
      }),
    );
    worker.addToRolePolicy(new PolicyStatement({ actions: ["bedrock:ApplyGuardrail"], resources: [guardrail.attrGuardrailArn] }));
    if (props.knowledgeBaseId) {
      worker.addToRolePolicy(
        new PolicyStatement({
          actions: ["bedrock:Retrieve"],
          resources: [`arn:aws:bedrock:${props.bedrockRegion ?? this.region}:${this.account}:knowledge-base/${props.knowledgeBaseId}`],
        }),
      );
    }

    // Workflow: triage -> wait for human decision (task token) -> finalize.
    const triage = new LambdaInvoke(this, "Triage", {
      lambdaFunction: worker,
      payload: TaskInput.fromObject({ step: "triage", exceptionId: JsonPath.stringAt("$.exceptionId") }),
      resultSelector: { "result.$": "$.Payload" },
      resultPath: "$.triage",
    });
    const awaitDecision = new LambdaInvoke(this, "AwaitHumanDecision", {
      lambdaFunction: worker,
      integrationPattern: IntegrationPattern.WAIT_FOR_TASK_TOKEN,
      payload: TaskInput.fromObject({ step: "requestApproval", exceptionId: JsonPath.stringAt("$.exceptionId"), taskToken: JsonPath.taskToken }),
      resultPath: "$.decision",
      taskTimeout: Timeout.duration(Duration.hours(24)),
    });
    const finalize = (name: string, decision: string) =>
      new LambdaInvoke(this, name, {
        lambdaFunction: worker,
        payload: TaskInput.fromObject({ step: "finalize", exceptionId: JsonPath.stringAt("$.exceptionId"), decision }),
        outputPath: "$.Payload",
      });
    awaitDecision.addCatch(finalize("FinalizeTimeout", "TIMEOUT"), { errors: ["States.Timeout"], resultPath: "$.error" });

    const definition = triage
      .next(awaitDecision)
      .next(
        new Choice(this, "Approved?")
          .when(Condition.stringEquals("$.decision.decision", "APPROVE"), finalize("FinalizeApproved", "APPROVE"))
          .otherwise(finalize("FinalizeRejected", "REJECT")),
      );

    const stateMachine = new StateMachine(this, "ExceptionWorkflow", {
      definitionBody: DefinitionBody.fromChainable(definition),
      tracingEnabled: true,
      logs: {
        destination: new LogGroup(this, "WorkflowLogs", { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
        level: LogLevel.ERROR,
      },
    });

    const api = new NodejsFunction(this, "Api", {
      ...common,
      entry: path.join(ROOT, "src/handlers/api.ts"),
      timeout: Duration.seconds(15),
      logGroup: new LogGroup(this, "ApiLogs", { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
      environment: { ...common.environment, STATE_MACHINE_ARN: stateMachine.stateMachineArn },
    });
    table.grantReadWriteData(api);
    stateMachine.grantStartExecution(api);
    stateMachine.grantTaskResponse(api);

    const httpApi = new HttpApi(this, "HttpApi", { defaultAuthorizer: new HttpIamAuthorizer() });
    const integration = new HttpLambdaIntegration("ApiIntegration", api);
    httpApi.addRoutes({ path: "/exceptions", methods: [HttpMethod.POST], integration });
    httpApi.addRoutes({ path: "/exceptions/{id}", methods: [HttpMethod.GET], integration });
    httpApi.addRoutes({ path: "/exceptions/{id}/decision", methods: [HttpMethod.POST], integration });

    new Alarm(this, "WorkerErrors", {
      metric: worker.metricErrors({ period: Duration.minutes(5) }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(new SnsAction(topic));

    new CfnOutput(this, "ApiUrl", { value: httpApi.apiEndpoint });
    new CfnOutput(this, "StateMachineArn", { value: stateMachine.stateMachineArn });
    new CfnOutput(this, "TableName", { value: table.tableName });
    new CfnOutput(this, "RunbookBucket", { value: runbookBucket.bucketName });
    new CfnOutput(this, "GuardrailId", { value: guardrail.attrGuardrailId });
  }
}
