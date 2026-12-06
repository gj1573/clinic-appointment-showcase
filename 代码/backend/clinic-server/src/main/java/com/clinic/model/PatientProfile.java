package com.clinic.model;

/** 返回给当前登录账号的就诊人档案。档案 ID 和账号 ID 分别标识就诊人和操作者。 */
public record PatientProfile(long id, String displayName) {
}
