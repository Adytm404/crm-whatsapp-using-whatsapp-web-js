// Express 4 does not catch a rejected promise from an async route handler or
// middleware: the request would hang. This patch (what express-async-errors
// does) forwards the rejection to next(err), so the JSON error handler in
// index.js answers. Require it before any router is created.
const Layer = require('express/lib/router/layer');

if (!Layer.prototype.__asyncPatched) {
  Layer.prototype.handle_request = function handleRequest(req, res, next) {
    const fn = this.handle;
    if (fn.length > 3) return next(); // error-handling middleware
    try {
      const result = fn(req, res, next);
      if (result && typeof result.then === 'function') result.then(undefined, next);
    } catch (error) {
      next(error);
    }
    return undefined;
  };
  Layer.prototype.__asyncPatched = true;
}

module.exports = {};
