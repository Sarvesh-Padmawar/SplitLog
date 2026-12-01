import React, { createContext, useEffect, useState } from "react";
import { socket } from "./socket";
import { useAuth } from "../../modules/auth/hooks/useAuth";

// eslint-disable-next-line react-refresh/only-export-components
export const SocketContext = createContext(null);

/**
 * SocketProvider manages the connection state and lifecycle of the global socket singleton.
 * It automatically connects when the user is authenticated, and disconnects on logout.
 */
export const SocketProvider = ({ children }) => {
  const { isAuthenticated } = useAuth();
  const [isConnected, setIsConnected] = useState(socket.connected);

  useEffect(() => {
    // Event listeners
    const onConnect = () => {
      setIsConnected(true);
      socket.emit("ping");
    };

    const onDisconnect = () => {
      setIsConnected(false);
    };

    const onConnectError = (error) => {
      console.error("Socket connection failed:", error.message);
      setIsConnected(false);
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);

    if (isAuthenticated) {
      socket.connect();
    } else {
      socket.disconnect();
    }

    // Cleanup: remove listeners and close connection if component unmounts
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.disconnect();
    };
  }, [isAuthenticated]);

  return (
    <SocketContext.Provider value={{ socket, isConnected }}>
      {children}
    </SocketContext.Provider>
  );
};
