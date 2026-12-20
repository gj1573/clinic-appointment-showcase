-- 仅导入已复制演示员工、仅有 01–03 结构的独立空样本。
INSERT INTO user_account (openid) VALUES ('demo:demo-a');
INSERT INTO patient_profile (owner_user_id,display_name)
VALUES (1,'F5-历史接诊'),(1,'F5-历史预约'),(1,'F5-历史取消');
INSERT INTO clinic_slot (doctor_id,service_date,period,capacity,remaining)
SELECT id,'2035-01-01','AM',3,1 FROM staff WHERE username='doctor-a';
INSERT INTO appointment (owner_user_id,patient_id,slot_id,status,request_id,created_at)
VALUES (1,1,1,'SEEN',UUID(),'2034-12-30 08:01:00'),
       (1,2,1,'BOOKED',UUID(),'2034-12-30 08:02:00'),
       (1,3,1,'CANCELLED',UUID(),'2034-12-30 08:03:00');
