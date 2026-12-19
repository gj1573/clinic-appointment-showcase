package com.clinic.common;

import org.springframework.http.HttpStatus;
import java.util.UUID;

public final class RequestKey {
    private RequestKey() {}

    // 将 UUID 统一成标准字符串，让同一个请求键始终能用相同的数据库键查找。
    public static String parse(String value) {
        if (value != null && value.length() == 36) {
            try {
                String canonical = UUID.fromString(value).toString();
                if (canonical.equalsIgnoreCase(value)) return canonical;
            } catch (IllegalArgumentException ignored) {
                // 解析失败时统一使用下方的参数错误响应。
            }
        }
        throw new ApiException(HttpStatus.BAD_REQUEST, "请求键须为有效的 UUID");
    }
}
