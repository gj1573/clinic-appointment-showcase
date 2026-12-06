package com.clinic.auth;

import com.clinic.common.ApiException;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.JwtParser;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;

@Component
public class JwtTokens {
    private static final String ISSUER = "clinic-appointment";
    private static final Duration LIFETIME = Duration.ofHours(8);

    private final SecretKey key;
    private final JwtParser parser;
    private final boolean demoEnabled;

    public JwtTokens(AuthProperties properties) {
        demoEnabled = properties.demoEnabled();
        byte[] secret = properties.secret().getBytes(StandardCharsets.UTF_8);
        if (secret.length < 32) {
            throw new IllegalArgumentException("CLINIC_JWT_SECRET 至少需要 32 字节");
        }
        key = Keys.hmacShaKeyFor(secret);
        parser = Jwts.parser().verifyWith(key).requireIssuer(ISSUER).build();
    }

    public String issue(Identity identity, boolean demo) {
        Instant now = Instant.now();
        return Jwts.builder().issuer(ISSUER).subject(Long.toString(identity.id()))
                .claim("role", identity.role().name()).claim("demo", demo).issuedAt(Date.from(now))
                .expiration(Date.from(now.plus(LIFETIME))).signWith(key).compact();
    }

    public Identity read(String token) {
        try {
            var claims = parser.parseSignedClaims(token).getPayload();
            long id = Long.parseLong(claims.getSubject());
            String role = claims.get("role", String.class);
            if (id <= 0 || role == null || claims.getExpiration() == null
                    || (!demoEnabled && Boolean.TRUE.equals(claims.get("demo", Boolean.class)))) {
                throw new IllegalArgumentException("Invalid identity claims");
            }
            return new Identity(id, Identity.Role.valueOf(role));
        } catch (JwtException | IllegalArgumentException exception) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "登录已失效，请重新登录");
        }
    }
}
