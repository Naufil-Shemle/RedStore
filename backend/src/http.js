export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path?.join('.') || 'Request';
    throw new HttpError(400, `${field}: ${issue?.message || 'Invalid value'}`);
  }
  return result.data;
}
