<template>
  <div class="workspace">
    <header class="site-header">
      <div class="brand"><span class="mark" aria-hidden="true">+</span> 门诊预约</div>
      <el-button v-if="staff" size="small" plain @click="signOut()">退出登录</el-button>
    </header>

    <main v-if="!staff" class="login-main">
      <section class="login-panel" aria-labelledby="login-title">
        <h1 id="login-title">员工登录</h1>
        <p class="subtitle">使用门诊工号进入工作台</p>
        <el-form @submit.native.prevent="signIn">
          <el-form-item label="工号" for="username">
            <el-input id="username" v-model.trim="username" autocomplete="username" maxlength="64" />
          </el-form-item>
          <el-form-item label="口令" for="password">
            <el-input id="password" v-model="password" type="password" autocomplete="current-password" />
          </el-form-item>
          <p v-if="error" class="error" role="alert">{{ error }}</p>
          <el-button type="primary" class="login-button" native-type="submit" :loading="pending">登录</el-button>
        </el-form>
      </section>
    </main>

    <main v-else class="home-main">
      <h1>{{ home.title }}</h1>
      <p class="subtitle">{{ staff.name }}</p>
      <slot-manager v-if="staff.role === 'ADMIN'" :token="staff.token" @expired="signOut" />
      <doctor-appointments v-else :token="staff.token" @expired="signOut" />
    </main>
  </div>
</template>

<script>
import { loginStaff } from './api'
import SlotManager from './SlotManager.vue'
import DoctorAppointments from './DoctorAppointments.vue'

// 从员工登录响应读取角色，决定展示排班还是接诊页面。
const staffHomes = {
  ADMIN: { title: '管理员工作台' },
  DOCTOR: { title: '医生工作台' }
}

export default {
  components: { SlotManager, DoctorAppointments },
  data() {
    return { staff: null, username: '', password: '', error: '', pending: false }
  },
  computed: {
    home() {
      return this.staff && staffHomes[this.staff.role]
    }
  },
  methods: {
    // 登录态只保存在这个根组件，接口返回登录失效时可统一退出。
    async signIn() {
      if (this.pending) return
      this.error = ''
      if (!this.username || !this.password) {
        this.error = '请输入工号和口令'
        return
      }
      this.pending = true
      try {
        const staff = await loginStaff(this.username, this.password)
        if (!staffHomes[staff.role]) throw new Error('当前账号无法进入工作台')
        this.staff = staff
        this.password = ''
      } catch (error) {
        this.error = error.message
      } finally {
        this.pending = false
      }
    },
    signOut(message = '') {
      this.staff = null
      this.username = ''
      this.error = message
    }
  }
}
</script>

<style>
:root {
  font-family: "Microsoft YaHei", system-ui, sans-serif;
  color: #163632;
  background: #f1f6f3;
}
* { box-sizing: border-box; }
body { margin: 0; }
.site-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 70px;
  padding: 0 max(24px, calc((100vw - 1040px) / 2));
  background: #fff;
  border-bottom: 1px solid #dce8e2;
}
.brand { display: flex; align-items: center; gap: 11px; font-size: 18px; font-weight: 700; }
.mark {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: #0e6a59;
  color: white;
  font-size: 25px;
}
.login-main { display: grid; place-items: start center; padding: clamp(40px, 10vh, 100px) 24px; }
.login-panel, .status-panel {
  border: 1px solid #dce8e2;
  background: #fff;
  border-radius: 16px;
  padding: clamp(22px, 5vw, 38px);
}
.login-panel { width: min(100%, 426px); box-shadow: 0 12px 35px #183e3010; }
h1 { margin: 0 0 6px; font-size: clamp(26px, 4vw, 36px); letter-spacing: -.03em; }
h2 { margin: 0 0 8px; font-size: 20px; }
.subtitle { margin: 0 0 25px; color: #526962; }
.error { margin: 0 0 14px; color: #a32626; }
.login-button { width: 100%; }
.workspace .el-button--primary { background-color: #0e6a59; border-color: #0e6a59; }
.workspace .el-button--primary:hover, .workspace .el-button--primary:focus { background-color: #137e6a; border-color: #137e6a; }
.workspace .el-input__inner:focus { border-color: #0e6a59; }
.home-main { max-width: 1088px; margin: 0 auto; padding: 52px 24px; }
.status-panel p { margin: 0; color: #526962; }
</style>
