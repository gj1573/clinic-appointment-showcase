package com.clinic.controller;

import com.clinic.common.Result;
import com.clinic.common.StrictTextDeserializer;
import com.clinic.service.IdentityService;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 患者与员工的公开登录入口。前者接收微信 code 或演示账号，后者接收工号和口令。 */
@RestController
public class LoginController {
    private final IdentityService identities;

    public LoginController(IdentityService identities) {
        this.identities = identities;
    }

    @PostMapping("/api/user/login")
    public Result<IdentityService.UserLogin> loginUser(@RequestBody UserCredentials body) {
        return Result.success(identities.loginUser(body.code(), body.demoAccount()));
    }

    @PostMapping("/api/staff/login")
    public Result<IdentityService.StaffLogin> loginStaff(@RequestBody StaffCredentials body) {
        return Result.success(identities.loginStaff(body.username(), body.password()));
    }

    public record UserCredentials(
            @JsonDeserialize(using = StrictTextDeserializer.class) String code,
            @JsonDeserialize(using = StrictTextDeserializer.class) String demoAccount) {
    }

    public record StaffCredentials(
            @JsonDeserialize(using = StrictTextDeserializer.class) String username,
            @JsonDeserialize(using = StrictTextDeserializer.class) String password) {
    }
}
