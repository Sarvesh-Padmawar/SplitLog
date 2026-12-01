import jwt from "jsonwebtoken";

/**
 * Helper to parse cookie headers into key-value pairs.
 */
const parseCookies = (cookieHeader) => {
  if (!cookieHeader) return {};
  return cookieHeader.split(";").reduce((acc, cookie) => {
    const parts = cookie.split("=");
    const key = parts[0]?.trim();
    const value = parts.slice(1).join("=")?.trim();
    if (key && value) {
      acc[key] = decodeURIComponent(value);
    }
    return acc;
  }, {});
};

/**
 * Socket.io middleware to authenticate incoming connections.
 * Extracts the HTTP-only 'jwt' cookie, verifies it, and attaches the userId to the socket.
 */
export const socketAuth = (socket, next) => {
  try {
    const suppliedSocketToken = socket.handshake.auth?.token;
    const isSocketToken = suppliedSocketToken !== undefined;
    const cookieHeader = socket.handshake.headers.cookie;
    const cookies = parseCookies(cookieHeader);
    const token = isSocketToken ? suppliedSocketToken : cookies.jwt;

    if (typeof token !== "string" || token.length === 0) {
      return next(new Error("Authentication error: Not authorized"));
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (
      !decoded.userId ||
      (isSocketToken
        ? decoded.purpose !== "socket"
        : decoded.purpose !== undefined && decoded.purpose !== "session")
    ) {
      return next(new Error("Authentication error: Invalid token purpose"));
    }
    
    // Attach user ID to socket instance
    socket.user = decoded.userId;
    next();
  } catch (error) {
    return next(new Error("Authentication error: Invalid token"));
  }
};
