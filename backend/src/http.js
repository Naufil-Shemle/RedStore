export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, result.error.issues[0]?.message || 'Invalid request');
  return result.data;
}
