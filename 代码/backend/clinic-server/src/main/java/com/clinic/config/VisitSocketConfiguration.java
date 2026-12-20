package com.clinic.config;

import com.clinic.service.VisitSocket;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

@Configuration
@EnableWebSocket
public class VisitSocketConfiguration implements WebSocketConfigurer {
    private final VisitSocket socket;
    private final String staffOrigin;

    public VisitSocketConfiguration(VisitSocket socket, @Value("${clinic.staff-origin}") String staffOrigin) {
        this.socket = socket;
        this.staffOrigin = staffOrigin;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(socket, "/ws/visits").setAllowedOrigins(staffOrigin);
    }
}
