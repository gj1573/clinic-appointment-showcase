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

/** 签发并验证本项目的 JWT。令牌包含主体 ID、角色、演示标记与有效期。 */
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
        // 令牌使用系统时间。测试开诊时推进医院时钟不会改变会话的有效期。
        Instant now = Instant.now();
        return Jwts.builder().issuer(ISSUER).subject(Long.toString(identity.id()))
                .claim("role", identity.role().name()).claim("demo", demo).issuedAt(Date.from(now))
                .expiration(Date.from(now.plus(LIFETIME))).signWith(key).compact();
    }

    public Identity read(String token) {
        return verify(token).identity();
    }

    public record Session(Identity identity, Instant expiresAt) {}

    public Session verify(String token) {
        try {
            // JWT 解析器校验签名、签发方和有效期，随后补充校验身份字段及演示开关。
            var claims = parser.parseSignedClaims(token).getPayload();
            long id = Long.parseLong(claims.getSubject());
            String role = claims.get("role", String.class);
            if (id <= 0 || role == null || claims.getExpiration() == null
                    || (!demoEnabled && Boolean.TRUE.equals(claims.get("demo", Boolean.class)))) {
                throw new IllegalArgumentException("Invalid identity claims");
            }
            return new Session(new Identity(id, Identity.Role.valueOf(role)), claims.getExpiration().toInstant());
        } catch (JwtException | IllegalArgumentException exception) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "登录已失效，请重新登录");
        }
    }
}
