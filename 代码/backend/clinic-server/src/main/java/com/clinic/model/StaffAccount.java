package com.clinic.model;

/** 员工登录查询使用的内部对象，含口令哈希和演示标记。 */
public record StaffAccount(long id, String passwordHash, StaffRole role, String name, boolean demoAccount) {
}
