package com.clinic.service;

import com.clinic.auth.Identity;
import com.clinic.auth.JwtTokens;
import com.clinic.mapper.VisitMapper.Audience;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.io.IOException;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@Component
public class VisitSocket extends TextWebSocketHandler {
    public record Change(long appointment, long slot, long version, Audience audience) {}
    private record Subscription(Identity identity, Instant until) {}
    private final Map<WebSocketSession, Subscription> clients = new ConcurrentHashMap<>();
    private final JwtTokens tokens;
    private final ObjectMapper json;

    public VisitSocket(JwtTokens tokens, ObjectMapper json) {
        this.tokens = tokens;
        this.json = json;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession socket) {
        socket.setTextMessageSizeLimit(4096);
        clients.put(socket, new Subscription(null, Instant.now().plusSeconds(5)));
    }

    @Override
    protected void handleTextMessage(WebSocketSession socket, TextMessage message) {
        Subscription pending = clients.get(socket);
        if (pending == null || !Instant.now().isBefore(pending.until())) {
            close(socket);
            return;
        }
        try {
            var frame = json.readTree(message.getPayload());
            if (pending.identity() != null) {
                if (frame.size() == 1 && "ping".equals(frame.path("type").asText())) {
                    send(socket, pending, "{\"type\":\"pong\"}");
                } else close(socket);
                return;
            }
            // 仅允许认证本人，禁止客户端选择账号、预约、排班或频道。
            if (frame.size() != 2 || !"auth".equals(frame.path("type").asText()) || !frame.path("token").isTextual()) {
                close(socket);
                return;
            }
            var session = tokens.verify(frame.get("token").textValue());
            var subscription = new Subscription(session.identity(), session.expiresAt());
            if (session.identity().role() == Identity.Role.ADMIN || !clients.replace(socket, pending, subscription)) {
                close(socket);
                return;
            }
            send(socket, subscription, "{\"type\":\"ready\"}");
        } catch (IOException | RuntimeException invalid) {
            close(socket);
        }
    }

    @TransactionalEventListener
    public void committed(Change change) {
        clients.forEach((socket, sub) -> {
            Identity who = sub.identity();
            if (who == null) return;
            boolean patient = who.role() == Identity.Role.PATIENT;
            if (who.id() != (patient ? change.audience().owner() : change.audience().doctor())) return;
            long id = patient ? change.appointment() : change.slot();
            send(socket, sub, "{\"type\":\"visit.changed\",\"id\":" + id + ",\"version\":" + change.version() + "}");
        });
    }

    private void send(WebSocketSession socket, Subscription sub, String payload) {
        synchronized (socket) {
            if (clients.get(socket) != sub) return;
            if (!Instant.now().isBefore(sub.until())) {
                close(socket);
                return;
            }
            try {
                socket.sendMessage(new TextMessage(payload));
            } catch (IOException | RuntimeException disconnected) {
                close(socket);
            }
        }
    }

    @Scheduled(fixedDelay = 1000)
    public void expire() {
        clients.forEach((socket, sub) -> {
            if (!Instant.now().isBefore(sub.until()) && clients.remove(socket, sub)) close(socket);
        });
    }

    private void close(WebSocketSession socket) {
        clients.remove(socket);
        try {
            socket.close(CloseStatus.POLICY_VIOLATION);
        } catch (IOException | RuntimeException ignored) {
            // 连接可能已由对端关闭。
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession socket, CloseStatus status) {
        clients.remove(socket);
    }
}
