package com.clinic.auth;

/** 业务令牌解析后的身份。患者角色的 id 指向登录账号，员工角色的 id 指向员工表。 */
public record Identity(long id, Role role) {
    public enum Role {
        PATIENT, ADMIN, DOCTOR
    }
}
