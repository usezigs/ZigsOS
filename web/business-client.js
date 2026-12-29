import { signedBusinessRequest } from "./business-auth.js";
import { PlanError, promotionStatus } from "./wallet-plan-model.js";

export class BusinessClient {
  constructor({ origin, identity, fetch: request = globalThis.fetch.bind(globalThis), onDenied = () => {} }) {
    this.origin = new URL(origin).origin; this.identity = identity; this.request = request; this.onDenied = onDenied;
  }
  async response(req) {
    let response;
    try { response = await this.request(req, { credentials: "same-origin", cache: "no-store", redirect: "error" }); }
    catch { throw new PlanError("offline", "The plans service did not answer. Keep this operation and retry its status before submitting again.", 503); }
    let result;
    try { result = await response.json(); }
    catch { throw new PlanError("service_unavailable", "The plans service returned an unreadable response.", 503); }
    if (!response.ok) {
      if ([401, 403].includes(response.status)) this.onDenied();
      throw new PlanError(result.error?.code || "service_unavailable",
        result.error?.message || "This operation is unavailable.", response.status);
    }
    return result;
  }
  async campaign() {
    const value = await this.response(new Request(this.origin + "/api/plans/campaign"));
    promotionStatus(value); return value;
  }
  async command(scope, body) {
    if (scope !== "campaign" && !/^[a-f0-9]{32}$/.test(scope)) {
      throw new PlanError("invalid_business", "Choose an available business.");
    }
    const path = scope === "campaign" ? "/api/plans/commands" : "/api/business/" + scope + "/commands";
    const identity = typeof this.identity === "function" ? await this.identity(scope) : this.identity;
    const request = await signedBusinessRequest(identity, this.origin + path, { body });
    return this.response(request);
  }
}
