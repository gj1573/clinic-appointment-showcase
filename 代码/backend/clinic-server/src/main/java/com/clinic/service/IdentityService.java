package com.clinic.service;

import com.clinic.auth.AuthProperties;
import com.clinic.auth.Identity;
import com.clinic.auth.JwtTokens;
import com.clinic.auth.WeChatSessionClient;
import com.clinic.common.ApiException;
import com.clinic.mapper.StaffMapper;
import com.clinic.mapper.UserAccountMapper;
import com.clinic.model.StaffAccount;
import com.clinic.model.StaffRole;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.util.Set;

/** 连接外部身份和本地账号，并按不同角色签发业务令牌。 */
@Service
public class IdentityService {
    private static final Set<String> DEMO_ACCOUNTS = Set.of("demo-a", "demo-b");
    private final AuthProperties properties;
    private final WeChatSessionClient wechat;
    private final UserAccountMapper users;
    private final StaffMapper staff;
    private final BCryptPasswordEncoder passwords;
    private final JwtTokens tokens;
    private final String unknownAccountHash;

    public IdentityService(AuthProperties properties, WeChatSessionClient wechat, UserAccountMapper users,
                           StaffMapper staff, BCryptPasswordEncoder passwords, JwtTokens tokens) {
        this.properties = properties;
        this.wechat = wechat;
        this.users = users;
        this.staff = staff;
        this.passwords = passwords;
        this.tokens = tokens;
        this.unknownAccountHash = passwords.encode("unknown staff account");
    }

    public UserLogin loginUser(String code, String demoAccount) {
        if ((code == null) == (demoAccount == null)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "请只提供微信登录凭证或一个演示账号");
        }
        String openid;
        if (demoAccount != null) {
            if (!properties.demoEnabled()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "当前环境未启用演示登录");
            }
            if (!DEMO_ACCOUNTS.contains(demoAccount)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "请选择有效的演示账号");
            }
            // 演示账号采用独立前缀，和微信 openid 的取值范围隔离。
            openid = "demo:" + demoAccount;
        } else {
            if (code.isBlank() || code.length() > 256) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "微信登录凭证格式不正确");
            }
            openid = wechat.exchange(code);
        }
        users.ensureAccount(openid);
        long id = users.findId(openid);
        return new UserLogin(tokens.issue(new Identity(id, Identity.Role.PATIENT), demoAccount != null), id);
    }

    public StaffLogin loginStaff(String username, String password) {
        if (username == null || password == null || username.isBlank() || password.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "请输入工号和口令");
        }
        if (!username.matches("[A-Za-z0-9._-]{1,64}")
                || password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw invalidCredentials();
        }
        StaffAccount account = staff.findByUsername(username);
        // 查不到工号时也做一次 BCrypt 校验，让不存在工号和口令错误走相近的耗时与提示。
        String hash = account == null ? unknownAccountHash : account.passwordHash();
        if (!passwords.matches(password, hash) || account == null
                || (account.demoAccount() && !properties.demoEnabled())) {
            throw invalidCredentials();
        }
        Identity identity = new Identity(account.id(), Identity.Role.valueOf(account.role().name()));
        return new StaffLogin(tokens.issue(identity, account.demoAccount()), account.id(), account.role(), account.name());
    }

    private ApiException invalidCredentials() {
        return new ApiException(HttpStatus.UNAUTHORIZED, "工号或口令错误");
    }

    public record UserLogin(String token, long userId) {
    }

    public record StaffLogin(String token, long staffId, StaffRole role, String name) {
    }
}
