/** An error whose message is safe and useful to show to the person. */
export class AppError extends Error {
  constructor(message: string, public status = 400, public code = "bad_request") { super(message); }
}
/** A call to an outside service failed. `unknown` = it may have gone through anyway. */
export class ExternalError extends AppError {
  constructor(message: string, public unknown = false, /** The status the other side answered with, when it did. */ public http?: number) { super(message, 502, unknown ? "external_unknown" : "external_failed"); }
}
