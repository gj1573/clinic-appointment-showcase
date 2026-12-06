package com.clinic.mapper;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Select;

public interface UserAccountMapper {
    @Insert("""
            INSERT INTO user_account (openid) VALUES (#{openid})
            ON DUPLICATE KEY UPDATE id = user_account.id
            """)
    void ensureAccount(String openid);

    @Select("SELECT id FROM user_account WHERE openid = #{openid}")
    long findId(String openid);
}
