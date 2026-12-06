package com.clinic.mapper;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Select;

/** 按微信 openid 或演示身份标识查找本地患者账号，并在首次登录时建立账号。 */
public interface UserAccountMapper {
    // openid 的唯一约束配合重复键处理，让同一身份重复登录仍对应同一个账号。
    @Insert("""
            INSERT INTO user_account (openid) VALUES (#{openid})
            ON DUPLICATE KEY UPDATE id = user_account.id
            """)
    void ensureAccount(String openid);

    @Select("SELECT id FROM user_account WHERE openid = #{openid}")
    long findId(String openid);
}
