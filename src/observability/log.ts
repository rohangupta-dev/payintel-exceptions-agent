/** Structured JSON logs plus CloudWatch Embedded Metric Format (EMF) metrics, with no extra dependencies. */
export function log(level: "INFO" | "WARN" | "ERROR", msg: string, fields: Record<string, unknown> = {}): void {
  if (process.env.VITEST) return;
  console.log(JSON.stringify({ level, msg, ts: new Date().toISOString(), ...fields }));
}

export function metrics(dimensions: Record<string, string>, values: Record<string, { value: number; unit: "Count" | "Milliseconds" | "None" }>): void {
  if (process.env.VITEST) return;
  const names = Object.keys(values);
  console.log(
    JSON.stringify({
      _aws: {
        Timestamp: Date.now(),
        CloudWatchMetrics: [
          {
            Namespace: "PayIntel/Exceptions",
            Dimensions: [Object.keys(dimensions)],
            Metrics: names.map((n) => ({ Name: n, Unit: values[n]!.unit })),
          },
        ],
      },
      ...dimensions,
      ...Object.fromEntries(names.map((n) => [n, values[n]!.value])),
    }),
  );
}
