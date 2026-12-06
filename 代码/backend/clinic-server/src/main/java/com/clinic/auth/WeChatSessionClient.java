package com.clinic.auth;

import com.clinic.common.ApiException;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;

import java.net.URI;
import java.time.Duration;
import java.util.Map;

/** 服务端用小程序的一次性登录 code 向微信换取 openid，再交给本地账号服务。 */
@Component
public class WeChatSessionClient {
    private final AuthProperties properties;
    private final RestTemplate http;
    private final ObjectMapper mapper;

    public WeChatSessionClient(AuthProperties properties, RestTemplateBuilder builder, ObjectMapper mapper) {
        this.properties = properties;
        this.mapper = mapper;
        this.http = builder.setConnectTimeout(Duration.ofSeconds(4)).setReadTimeout(Duration.ofSeconds(5)).build();
    }

    public String exchange(String code) {
        if (properties.wechatAppId().isBlank() || properties.wechatSecret().isBlank()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "微信登录暂未配置");
        }
        URI uri = UriComponentsBuilder.fromHttpUrl("https://api.weixin.qq.com/sns/jscode2session")
                .queryParam("appid", "{appid}").queryParam("secret", "{secret}")
                .queryParam("js_code", "{code}").queryParam("grant_type", "authorization_code")
                .encode().buildAndExpand(Map.of("appid", properties.wechatAppId(),
                        "secret", properties.wechatSecret(), "code", code)).toUri();
        // 只映射登录所需的 openid 和错误码，微信返回的会话密钥不进入本地业务令牌。
        Session session;
        try {
            String body = http.getForObject(uri, String.class);
            session = body == null ? null : mapper.readValue(body, Session.class);
        } catch (RestClientException | JsonProcessingException exception) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "微信登录服务暂时不可用，请重试");
        }
        if (session == null || (session.errcode() != null && session.errcode() == -1)) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "微信登录服务暂时不可用，请重试");
        }
        if ((session.errcode() != null && session.errcode() != 0)
                || session.openid() == null || !session.openid().matches("[A-Za-z0-9_-]{1,128}")) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "微信登录凭证无效，请重新登录");
        }
        return session.openid();
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Session(String openid, Integer errcode) {
    }
}
