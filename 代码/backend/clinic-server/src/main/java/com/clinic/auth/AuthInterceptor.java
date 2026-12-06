package com.clinic.auth;

import com.clinic.common.ApiException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;

import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletResponse;

/** 在调用 Controller 之前校验业务令牌及角色，并把可信身份写入当前请求。 */
@Component
public class AuthInterceptor implements HandlerInterceptor {
    public static final String CURRENT_IDENTITY = "clinic.currentIdentity";
    private static final String BEARER = "Bearer ";
    private final JwtTokens tokens;

    public AuthInterceptor(JwtTokens tokens) {
        this.tokens = tokens;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (!(handler instanceof HandlerMethod method)) {
            return true;
        }
        // 先读方法上的角色要求，再回退到类级别。登录方法没有角色注解，因此可直接调用。
        RequireRole rule = method.getMethodAnnotation(RequireRole.class);
        if (rule == null) {
            rule = method.getBeanType().getAnnotation(RequireRole.class);
        }
        if (rule == null) {
            return true;
        }
        String authorization = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (authorization == null || !authorization.regionMatches(true, 0, BEARER, 0, BEARER.length())
                || authorization.length() <= BEARER.length()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "请先登录");
        }
        Identity identity = tokens.read(authorization.substring(BEARER.length()));
        if (identity.role() != rule.value()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "当前账号无权访问");
        }
        // Controller 通过 @RequestAttribute 读取身份，请求体和查询参数中的账号 ID 无法覆盖它。
        request.setAttribute(CURRENT_IDENTITY, identity);
        return true;
    }
}
