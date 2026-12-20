import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

export class HttpError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function mapPostgresRpcError(message: string): { status: number; code: string; message: string } | null {
  const known: [string, number, string][] = [
    ['INVALID_QR:', 404, 'INVALID_QR'],
    ['EXPIRED_QR:', 410, 'EXPIRED_QR'],
    ['TABLE_UNAVAILABLE:', 403, 'TABLE_UNAVAILABLE'],
    ['CART_EMPTY:', 400, 'CART_EMPTY'],
    ['INVALID_QUANTITY:', 400, 'INVALID_QUANTITY'],
    ['ITEM_NOT_FOUND:', 404, 'ITEM_NOT_FOUND'],
    ['ITEM_UNAVAILABLE:', 409, 'ITEM_UNAVAILABLE'],
    ['ORDER_NOT_FOUND:', 404, 'ORDER_NOT_FOUND'],
    ['INVALID_TRANSITION:', 409, 'INVALID_TRANSITION'],
    ['GPS_VERIFICATION_REQUIRED:', 403, 'GPS_VERIFICATION_REQUIRED'],
    ['GPS_AUTHORIZATION_INVALID:', 403, 'GPS_AUTHORIZATION_INVALID'],
    ['GPS_OUT_OF_RANGE:', 403, 'GPS_OUT_OF_RANGE'],
    ['INVALID_COORDINATES:', 400, 'INVALID_COORDINATES'],
    ['INVALID_PHONE:', 400, 'INVALID_PHONE'],
    ['PHONE_VERIFICATION_REQUIRED:', 403, 'PHONE_VERIFICATION_REQUIRED'],
    ['OTP_NOT_FOUND:', 404, 'OTP_NOT_FOUND'],
    ['OTP_EXPIRED:', 410, 'OTP_EXPIRED'],
    ['OTP_ATTEMPTS_EXCEEDED:', 429, 'OTP_ATTEMPTS_EXCEEDED'],
    ['INVALID_OTP:', 400, 'INVALID_OTP'],
    ['COUPON_UNAVAILABLE:', 409, 'COUPON_UNAVAILABLE'],
    ['INVALID_PAYMENT_STATUS:', 400, 'INVALID_PAYMENT_STATUS'],
    ['INVALID_INPUT:', 400, 'INVALID_INPUT'],
    ['FORBIDDEN:', 403, 'FORBIDDEN'],
    ['UNAUTHORIZED:', 401, 'UNAUTHORIZED'],
  ];

  for (const [prefix, status, code] of known) {
    if (message.includes(prefix)) {
      const clean = message.split(prefix)[1]?.trim() || message;
      return { status, code, message: clean };
    }
  }
  return null;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Validation failed.',
      details: err.flatten().fieldErrors,
    });
    return;
  }

  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: err.message,
      code: err.code,
    });
    return;
  }

  if (err instanceof Error) {
    const mapped = mapPostgresRpcError(err.message);
    if (mapped) {
      res.status(mapped.status).json({
        error: mapped.message,
        code: mapped.code,
      });
      return;
    }
    console.error('[API Error]', err);
    res.status(500).json({ error: 'Internal server error.' });
    return;
  }

  console.error('[API Unknown Error]', err);
  res.status(500).json({ error: 'Internal server error.' });
}
