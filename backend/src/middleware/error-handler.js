export function errorHandler(error, request, response, next) {
  if (response.headersSent) {
    next(error);
    return;
  }

  let statusCode;
  if (error.name === "ZodError") {
    statusCode = 400;
  } else if (Number.isInteger(error.statusCode)) {
    statusCode = error.statusCode;
  } else {
    statusCode = 500;
  }

  let code;
  if (error.name === "ZodError") {
    code = "VALIDATION_ERROR";
  } else if (statusCode === 500) {
    code = "INTERNAL_ERROR";
  } else if (error.code) {
    code = error.code;
  } else {
    code = "REQUEST_ERROR";
  }

  let message;
  if (statusCode === 500) {
    message = "An unexpected error occurred";
  } else if (error.name === "ZodError") {
    message = "Request validation failed";
  } else {
    message = error.message;
  }

  if (statusCode === 500) {
    console.error("Unhandled request error:", error.message);
  }

  response.status(statusCode).json({
    success: false,
    error: { code, message },
  });
}
