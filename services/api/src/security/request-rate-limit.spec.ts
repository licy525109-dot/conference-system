import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSensitiveEndpointRateLimiter } from "./request-rate-limit";

describe("sensitive endpoint rate limiter", () => {
  it("shares guest lookup quotas across links and path variants while isolating page loads, submissions and IPs", () => {
    const limiter = createSensitiveEndpointRateLimiter();
    function request(method: string, path: string, ip = "203.0.113.51") {
      let status = 0;
      const headers = new Map<string, string>();
      limiter({ method, path, ip, socket: {} }, {
        setHeader: (name, value) => { headers.set(name, value); },
        status: code => ({ json: () => { status = code; } })
      }, () => { status = 200; });
      if (status === 429) {
        assert.equal(headers.get("RateLimit-Remaining"), "0");
        assert.ok(Number(headers.get("Retry-After")) > 0);
      }
      return status;
    }
    for (let i = 0; i < 600; i++) {
      assert.equal(request("POST", i % 2 ? `/API/GUEST-LOOKUPS/${i}/QUERY/` : `/api/guest-lookups/${i}/query`), 200);
    }
    assert.equal(request("POST", "/api/guest-lookups/another/query"), 429);
    for (let i = 0; i < 1800; i++) {
      assert.equal(request("GET", i % 2 ? `/API/GUEST-LOOKUPS/${i}/PAGE/` : `/api/guest-lookups/${i}`), 200);
    }
    assert.equal(request("GET", "/api/guest-lookups/another/page"), 429);
    assert.equal(request("GET", "/api/guest-lookups/another/"), 429);
    assert.equal(request("POST", "/api/guest-lookups/another/query", "203.0.113.52"), 200);
    assert.equal(request("GET", "/api/guest-lookups/another", "203.0.113.52"), 200);
  });
  it("shares the public check-in image quota across assets without consuming the submit quota", () => {
    const limiter = createSensitiveEndpointRateLimiter();
    let accepted = 0, status = 0;
    const response = { setHeader: () => undefined, status: (code: number) => ({ json: () => { status = code; } }) };
    for (let index = 0; index < 601; index++) limiter({ method: "GET", path: `/API/EXTERNAL-CHECKINS/${index}/IMAGES/${index}/`, ip: "203.0.113.44", socket: {} }, response, () => { accepted++; });
    assert.equal(accepted, 600); assert.equal(status, 429);
    limiter({ method: "POST", path: "/api/external-checkins/example/submit", ip: "203.0.113.44", socket: {} }, response, () => { accepted++; });
    assert.equal(accepted, 601);
  });
  it("limits external check-in across token, case and trailing-slash variations", () => {
    const limiter = createSensitiveEndpointRateLimiter();
    let accepted = 0, status = 0;
    const response = { setHeader: () => undefined, status: (code: number) => ({ json: () => { status = code; } }) };
    for (let index = 0; index < 121; index++) limiter({ method: "POST", path: index % 2 ? `/API/EXTERNAL-CHECKINS/${index}/SUBMIT/` : `/api/external-checkins/${index}/submit`, ip: "203.0.113.41", socket: {} }, response, () => { accepted++; });
    assert.equal(accepted, 120); assert.equal(status, 429);
    limiter({ method: "POST", path: "/api/external-checkins/example/submit", ip: "203.0.113.42", socket: {} }, response, () => { accepted++; });
    assert.equal(accepted, 121);
  });
  it("shares the invitation signing quota across tokens to prevent token rotation bypass", () => {
    const limiter = createSensitiveEndpointRateLimiter();
    let accepted = 0;
    let status = 0;
    const response = { setHeader: () => undefined, status: (code: number) => ({ json: () => { status = code; } }) };
    for (let index = 0; index < 61; index++) {
      limiter({ method: "GET", path: `/api/invitations/${index}/wechat`, ip: "203.0.113.30", socket: {} }, response, () => { accepted++; });
    }
    assert.equal(accepted, 60);
    assert.equal(status, 429);
  });
  for (const [route, limit] of [["preview", 60], ["claim", 10]] as const) {
    it(`limits private coupon ${route} attempts independently per caller`, () => {
      const limiter = createSensitiveEndpointRateLimiter();
      let nextCalls = 0;
      let statusCode = 0;
      const request = { method: "POST", path: `/api/coupon-distributions/${route}`, ip: "203.0.113.11", socket: {} };
      const response = { setHeader: () => undefined, status: (code: number) => ({ json: () => { statusCode = code; } }) };
      for (let attempt = 0; attempt <= limit; attempt++) limiter(request, response, () => { nextCalls++; });
      assert.equal(nextCalls, limit);
      assert.equal(statusCode, 429);
      limiter({ ...request, ip: "203.0.113.12" }, response, () => { nextCalls++; });
      assert.equal(nextCalls, limit + 1);
    });
  }

  it("limits repeated admin mobile binding attempts", () => {
    const limiter = createSensitiveEndpointRateLimiter();
    let nextCalls = 0;
    let statusCode = 0;
    let body: unknown;
    const request = {
      method: "POST",
      path: "/api/admin/mobile/login-and-bind",
      ip: "203.0.113.10",
      socket: {}
    };
    const response = {
      setHeader: () => undefined,
      status: (code: number) => ({
        json: (value: unknown) => {
          statusCode = code;
          body = value;
        }
      })
    };

    for (let attempt = 0; attempt < 11; attempt += 1) {
      limiter(request, response, () => {
        nextCalls += 1;
      });
    }

    assert.equal(nextCalls, 10);
    assert.equal(statusCode, 429);
    assert.deepEqual(body, { code: "TOO_MANY_REQUESTS", message: "请求过于频繁，请稍后再试" });
  });

  it("limits repeated registration order creation", () => {
    const limiter = createSensitiveEndpointRateLimiter();
    let nextCalls = 0;
    let statusCode = 0;
    const request = {
      method: "POST",
      path: "/api/registration/orders",
      ip: "203.0.113.20",
      socket: {}
    };
    const response = {
      setHeader: () => undefined,
      status: (code: number) => ({
        json: () => {
          statusCode = code;
        }
      })
    };

    for (let attempt = 0; attempt < 21; attempt += 1) {
      limiter(request, response, () => {
        nextCalls += 1;
      });
    }

    assert.equal(nextCalls, 20);
    assert.equal(statusCode, 429);
  });
});
