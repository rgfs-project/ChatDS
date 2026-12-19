import helmet from 'helmet';
import type { RequestHandler } from 'express';

export interface SecurityOptions {
  isProduction: boolean;
}

export function securityHeaders(options: SecurityOptions): RequestHandler {
  const connectSrc = options.isProduction
    ? ["'self'"]
    : [
        "'self'",
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'ws://localhost:5173',
        'ws://127.0.0.1:5173',
      ];
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'self'"],
        'base-uri': ["'self'"],
        'script-src': options.isProduction ? ["'self'"] : ["'self'", "'unsafe-inline'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:', 'blob:'],
        'font-src': ["'self'"],
        'connect-src': connectSrc,
        'media-src': ["'self'"],
        'worker-src': ["'self'", 'blob:'],
        'manifest-src': ["'self'"],
        'object-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        'form-action': ["'self'"],
        ...(options.isProduction ? { 'upgrade-insecure-requests': [] } : {}),
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
    frameguard: { action: 'deny' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    hsts: options.isProduction ? { maxAge: 15_552_000, includeSubDomains: true } : false,
    xContentTypeOptions: true,
  });
}

export function permissionsPolicy(): RequestHandler {
  return (_req, res, next) => {
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
    );
    next();
  };
}

export function apiCacheControl(): RequestHandler {
  return (req, res, next) => {
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  };
}
