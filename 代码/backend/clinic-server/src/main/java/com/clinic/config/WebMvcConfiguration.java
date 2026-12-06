package com.clinic.config;

import com.clinic.auth.AuthInterceptor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** 注册业务 API 的身份拦截器，并配置员工工作台跨源访问后端所需的 CORS 规则。 */
@Configuration
public class WebMvcConfiguration implements WebMvcConfigurer {
    private final AuthInterceptor auth;
    private final String staffOrigin;

    public WebMvcConfiguration(AuthInterceptor auth, @Value("${clinic.staff-origin}") String staffOrigin) {
        this.auth = auth;
        this.staffOrigin = staffOrigin;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(auth).addPathPatterns("/api/**");
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        // 员工工作台可从配置的前端来源携带 Authorization 请求 API。
        registry.addMapping("/api/**").allowedOrigins(staffOrigin)
                .allowedMethods("GET", "POST").allowedHeaders(HttpHeaders.AUTHORIZATION, HttpHeaders.CONTENT_TYPE);
    }
}
