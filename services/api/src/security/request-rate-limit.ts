interface RequestLike {
  method: string;
  path: string;
  ip?: string;
  socket: { remoteAddress?: string };
}

interface ResponseLike {
  setHeader(name: string, value: string): void;
  status(code: number): { json(body: unknown): void };
}

type NextFunction = () => void;

interface RateLimitRule {
  bucket?: string;
  pattern: RegExp;
  methods: string[];
  limit: number;
  windowMs: number;
}

interface Counter {
  count: number;
  resetAt: number;
}

const RULES: RateLimitRule[] = [
  { pattern: /^\/api\/guest-lookups\/[^/]+\/query\/?$/i, bucket: "guest-lookup-query", methods: ["POST"], limit: 600, windowMs: 60_000 },
  { pattern: /^\/api\/guest-lookups\/[^/]+(?:\/page)?\/?$/i, bucket: "guest-lookup-open", methods: ["GET"], limit: 1800, windowMs: 60_000 },
  { pattern: /^\/api\/live-board-wps\/pair\/?$/i, bucket: "wps-pair", methods: ["POST"], limit: 12, windowMs: 60_000 },
  { pattern: /^\/api\/live-board-wps\/frame\/?$/i, bucket: "wps-frame", methods: ["POST"], limit: 240, windowMs: 60_000 },
  { pattern: /^\/api\/admin\/live-board\/[^/]+\/wps\/view\/?$/i, bucket: "wps-view", methods: ["POST"], limit: 2400, windowMs: 60_000 },
  { pattern: /^\/api\/live-board-wps\/page\/?$/i, bucket: "wps-page", methods: ["POST"], limit: 900, windowMs: 60_000 },
  { pattern: /^\/api\/admin\/live-board\/[^/]+\/wps\/create\/?$/i, bucket: "wps-create", methods: ["POST"], limit: 20, windowMs: 60_000 },
  { pattern: /^\/api\/admin\/live-board\/[^/]+\/wps\/(?:read|close|share)\/?$/i, bucket: "wps-read", methods: ["POST"], limit: 1200, windowMs: 60_000 },
  { pattern: /^\/api\/conferences\/[^/]+\/registration-(?:link|code)\/?$/, bucket: "conference-registration-entry", methods: ["POST", "GET"], limit: 120, windowMs: 60_000 },
  { pattern: /^\/api\/judging\/[^/]+\/entry\/[^/]+\/identify\/?$/i, bucket: "judging-name-match", methods: ["POST"], limit: 600, windowMs: 60_000 },
  { pattern: /^\/api\/external-checkins\/[^/]+\/images\/[^/]+\/?$/i, bucket: "external-checkin-image", methods: ["GET"], limit: 600, windowMs: 60_000 },
  { pattern: /^\/api\/external-checkins\/[^/]+\/submit\/?$/i, bucket: "external-checkin-submit", methods: ["POST"], limit: 120, windowMs: 60_000 },
  { pattern: /^\/api\/external-checkins\/[^/]+(?:\/page)?\/?$/i, bucket: "external-checkin-meta", methods: ["GET"], limit: 300, windowMs: 60_000 },
  { pattern: /^\/api\/certificates\/[^/]+\/search$/, bucket: "certificate-search", methods: ["POST"], limit: 30, windowMs: 60_000 },
  { pattern: /^\/api\/certificates\/[^/]+\/image$/, bucket: "certificate-image", methods: ["POST"], limit: 60, windowMs: 60_000 },
  { pattern: /^\/api\/admin\/certificates\/[^/]+\/preview$/, bucket: "certificate-preview", methods: ["POST"], limit: 60, windowMs: 60_000 },
  { pattern: /^\/api\/invitations\/[^/]+\/(wechat|qrcode)$/, bucket: "invitation-wechat", methods: ["GET"], limit: 60, windowMs: 60_000 },
  { pattern: /^\/api\/admin\/invitations\/settings\/wechat\/test$/, bucket: "invitation-wechat-test", methods: ["POST"], limit: 10, windowMs: 60_000 },
  { pattern: /^(\/api\/invitations|\/i)\/[^/]+$/, bucket: "invitation-public", methods: ["GET"], limit: 300, windowMs: 60_000 },
  { pattern: /^\/api\/admin\/auth\/login$/, methods: ["POST"], limit: 10, windowMs: 15 * 60_000 },
  { pattern: /^\/api\/admin\/mobile\/login-and-bind$/, methods: ["POST"], limit: 10, windowMs: 15 * 60_000 },
  { pattern: /^\/api\/auth\/wechat\/login$/, methods: ["POST"], limit: 60, windowMs: 60_000 },
  { pattern: /^\/api\/auth\/me\/phone\/wechat$/, methods: ["POST"], limit: 10, windowMs: 10 * 60_000 },
  { pattern: /^\/api\/registration\/orders$/, methods: ["POST"], limit: 20, windowMs: 60_000 },
  { pattern: /^\/api\/cart\/checkout\/(registration|products)$/, methods: ["POST"], limit: 20, windowMs: 60_000 },
  { pattern: /^\/api\/mall\/orders$/, methods: ["POST"], limit: 20, windowMs: 60_000 },
  { pattern: /^\/api\/payments\/(wechat\/prepay|mock\/confirm)$/, methods: ["POST"], limit: 60, windowMs: 60_000 },
  { pattern: /^\/api\/orders\/[^/]+\/payment-status$/, methods: ["GET"], limit: 120, windowMs: 60_000 },
  { pattern: /^\/api\/mall\/orders\/[^/]+\/payments\/(wechat\/prepay|mock-pay)$/, methods: ["POST"], limit: 60, windowMs: 60_000 },
  { pattern: /^\/api\/mall\/orders\/[^/]+\/payment-status$/, methods: ["GET"], limit: 120, windowMs: 60_000 },
  { pattern: /^\/api\/coupons\/claim$/, methods: ["POST"], limit: 10, windowMs: 60_000 },
  { pattern: /^\/api\/coupon-distributions\/preview$/, methods: ["POST"], limit: 60, windowMs: 60_000 },
  { pattern: /^\/api\/coupon-distributions\/claim$/, methods: ["POST"], limit: 10, windowMs: 60_000 },
  { pattern: /^\/api\/conferences\/[^/]+\/ai\/ask$/, methods: ["POST"], limit: 20, windowMs: 60_000 },
  { pattern: /^\/api\/checkin\/self$/, methods: ["POST"], limit: 10, windowMs: 60_000 },
  { pattern: /^\/api\/checkin\/(scan|staff-scan)$/, methods: ["POST"], limit: 120, windowMs: 60_000 },
  { pattern: /^\/api\/my\/refunds$/, methods: ["POST"], limit: 10, windowMs: 60_000 },
  { pattern: /^\/api\/my\/uploads\/aftersale$/, methods: ["POST"], limit: 20, windowMs: 60_000 },
  { pattern: /^\/api\/my\/mall-aftersales$/, methods: ["POST"], limit: 10, windowMs: 60_000 },
  { pattern: /^\/api\/invoices$/, methods: ["POST"], limit: 10, windowMs: 60_000 },
  { pattern: /^\/api\/notifications\/subscribe$/, methods: ["POST"], limit: 30, windowMs: 60_000 }
];

export function createSensitiveEndpointRateLimiter() {
  const counters = new Map<string, Counter>();
  let lastCleanupAt = 0;

  return (request: RequestLike, response: ResponseLike, next: NextFunction): void => {
    const rule = RULES.find((item) => item.methods.includes(request.method) && item.pattern.test(request.path));
    if (!rule) return next();

    const now = Date.now();
    if (now - lastCleanupAt >= 60_000) {
      for (const [key, counter] of counters) {
        if (counter.resetAt <= now) counters.delete(key);
      }
      lastCleanupAt = now;
    }

    const key = `${request.ip || request.socket.remoteAddress || "unknown"}:${request.method}:${rule.bucket || request.path}`;
    const current = counters.get(key);
    const counter = !current || current.resetAt <= now
      ? { count: 1, resetAt: now + rule.windowMs }
      : { count: current.count + 1, resetAt: current.resetAt };
    counters.set(key, counter);

    response.setHeader("RateLimit-Limit", String(rule.limit));
    response.setHeader("RateLimit-Remaining", String(Math.max(0, rule.limit - counter.count)));
    response.setHeader("RateLimit-Reset", String(Math.ceil(counter.resetAt / 1000)));
    if (counter.count <= rule.limit) return next();

    response.setHeader("Retry-After", String(Math.max(1, Math.ceil((counter.resetAt - now) / 1000))));
    response.status(429).json({ code: "TOO_MANY_REQUESTS", message: "请求过于频繁，请稍后再试" });
  };
}
