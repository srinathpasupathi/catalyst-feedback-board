'use strict';

// An error whose message is safe to show to the caller.
class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

module.exports = { HttpError };
