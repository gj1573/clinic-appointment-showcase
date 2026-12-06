package com.clinic.mapper;

import com.clinic.model.PatientProfile;
import org.apache.ibatis.annotations.Arg;
import org.apache.ibatis.annotations.ConstructorArgs;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

/** 维护账号与就诊人档案的归属，并为挂号提供归属校验。 */
public interface PatientMapper {
    @Select("SELECT EXISTS (SELECT 1 FROM patient_profile WHERE id = #{id} AND owner_user_id = #{ownerUserId})")
    boolean isOwnedBy(@Param("id") long id, @Param("ownerUserId") long ownerUserId);

    // MyBatis 把数据库生成的主键回填到 NewPatient，Service 用它组装新增响应。
    @Insert("INSERT INTO patient_profile (owner_user_id, display_name) VALUES (#{ownerUserId}, #{displayName})")
    @Options(useGeneratedKeys = true, keyProperty = "id")
    void insert(NewPatient patient);

    @Select("SELECT id, display_name FROM patient_profile WHERE owner_user_id = #{ownerUserId} ORDER BY id")
    @ConstructorArgs({
            @Arg(column = "id", javaType = long.class, id = true),
            @Arg(column = "display_name", javaType = String.class)
    })
    List<PatientProfile> findByOwner(long ownerUserId);

    final class NewPatient {
        private final long ownerUserId;
        private final String displayName;
        private long id;

        public NewPatient(long ownerUserId, String displayName) {
            this.ownerUserId = ownerUserId;
            this.displayName = displayName;
        }

        public long getOwnerUserId() {
            return ownerUserId;
        }

        public String getDisplayName() {
            return displayName;
        }

        public long getId() {
            return id;
        }

        public void setId(long id) {
            this.id = id;
        }
    }
}
