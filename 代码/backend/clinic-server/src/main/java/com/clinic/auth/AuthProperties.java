package com.clinic.auth;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.ConstructorBinding;

@ConstructorBinding
@ConfigurationProperties("clinic.auth")
public record AuthProperties(String secret, boolean demoEnabled, String demoPassword,
                             String wechatAppId, String wechatSecret) {
}
