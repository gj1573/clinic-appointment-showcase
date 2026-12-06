package com.clinic.auth;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.ConstructorBinding;

/** 绑定 application.yml 中 clinic.auth 下的签名密钥、演示开关和微信凭证。 */
@ConstructorBinding
@ConfigurationProperties("clinic.auth")
public record AuthProperties(String secret, boolean demoEnabled, String demoPassword,
                             String wechatAppId, String wechatSecret) {
}
