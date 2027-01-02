import { z } from 'zod';
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const deliveryAddressSchema = z.string().max(500)
  .refine(value => !Array.from(value).some(char =>
    (char.charCodeAt(0) < 32 && !/[\t\r\n]/.test(char)) || char.charCodeAt(0) === 127),
  'Enter a valid delivery address')
  .transform(value => value.replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ').trim())
  .pipe(z.string().min(10).max(500));
export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path?.join('.') || 'Request';
    const messages = {
      cardId: 'Enter a valid demo card ID, such as DEMO-1001.',
      validUntil: 'Enter a valid card expiry date.',
      deliveryAddress: 'Enter a complete delivery address without control characters.',
      otp: 'Enter the six-digit email code.',
      email: 'Enter a valid email address.',
      password: 'Enter a valid password of at least 8 characters.'
    };
    throw new HttpError(400, messages[field] || 'Check the information you entered and try again.');
  }
  return result.data;
}
