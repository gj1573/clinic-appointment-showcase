-- Run after 01–03 in the disposable CI database. The historical doctor cannot log in.
USE clinic_ch10_ci;
INSERT INTO staff (username, password_hash, role, name, department_id)
SELECT 'legacy-doctor', REPEAT('!', 60), 'DOCTOR', '历史医生', id FROM department WHERE name='内科';
INSERT INTO user_account (openid) VALUES ('demo:demo-a');
SET @owner = LAST_INSERT_ID();
INSERT INTO clinic_slot (doctor_id, service_date, period, capacity, remaining)
SELECT id, '2034-12-31', 'AM', 3, 1 FROM staff WHERE username='legacy-doctor';
SET @slot = LAST_INSERT_ID();
INSERT INTO patient_profile (owner_user_id, display_name)
VALUES (@owner,'F5-历史接诊'), (@owner,'F5-历史预约'), (@owner,'F5-历史取消');
INSERT INTO appointment (owner_user_id, patient_id, slot_id, status, request_id)
SELECT @owner, id, @slot,
       CASE display_name WHEN 'F5-历史接诊' THEN 'SEEN' WHEN 'F5-历史预约' THEN 'BOOKED' ELSE 'CANCELLED' END,
       UUID()
FROM patient_profile WHERE owner_user_id=@owner;
