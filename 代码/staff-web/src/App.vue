<template>
  <div class="workspace">
    <main v-if="!staff" class="login-main">
      <div class="scenery">
        <div class="brand"><img src="./assets/brand.svg" alt="">门诊预约系统</div>
        <div class="welcome">
          <div>门诊工作台<svg width="108" height="44" viewBox="0 0 108 44" fill="none" aria-hidden="true">
            <path d="M2 24H27L34 15L43 31L53 3L64 41L73 20L78 24H105" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="3.2"/>
          </svg></div>
          <p>排班管理<span/> 预约查询<span/> 叫号接诊</p>
        </div>
      </div>
      <section class="login-panel" aria-labelledby="login-title">
        <div class="login-content">
          <h1 id="login-title">员工登录</h1>
          <p class="subtitle">欢迎回来，请使用工号和口令登录</p>
          <el-form @submit.native.prevent="signIn">
            <el-form-item label="工号" for="username">
              <el-input id="username" v-model.trim="username" autocomplete="username" maxlength="64"
                        placeholder="请输入工号" :disabled="pending">
                <clinic-icon slot="prefix" name="user" />
              </el-input>
            </el-form-item>
            <el-form-item label="口令" for="password">
              <el-input id="password" v-model="password" :type="reveal ? 'text' : 'password'"
                        placeholder="请输入口令" autocomplete="current-password" :disabled="pending">
                <clinic-icon slot="prefix" name="lock" />
                <button slot="suffix" class="eye-button" type="button" :aria-label="reveal ? '隐藏口令' : '显示口令'"
                        :aria-pressed="reveal" @click="reveal = !reveal">
                  <clinic-icon :name="reveal ? 'eye' : 'hidden'" />
                </button>
              </el-input>
            </el-form-item>
            <div class="login-options">
              <label><input type="checkbox" v-model="remember" @change="forgetIfUnchecked">记住工号</label>
              <button class="text-button" type="button" aria-controls="help" :aria-expanded="help" @click="help = !help">
                登录帮助<clinic-icon name="help" />
              </button>
            </div>
            <div id="help" v-if="help" class="feedback">管理员和医生使用同一入口。若忘记口令或没有工号，请联系院内系统管理员。</div>
            <p v-if="error" class="error feedback" role="alert">{{ error }}</p>
            <el-button type="primary" class="login-button" native-type="submit" :loading="pending">
              {{ pending ? '登录中…' : '登录' }}<clinic-icon v-if="!pending" name="arrow" />
            </el-button>
          </el-form>
          <div class="access"><clinic-icon name="shield" />仅限本院工作人员使用</div>
        </div>
      </section>
    </main>

    <template v-else>
      <header class="site-header">
        <div class="header-inner">
          <div class="brand"><img src="./assets/brand.svg" alt="">门诊预约系统</div>
          <span class="role">{{ home.title }}</span>
          <div class="identity"><span class="avatar" aria-hidden="true">{{ staff.name.slice(0, 1) }}</span>{{ staff.name }}</div>
          <button class="logout" type="button" @click="signOut()"><clinic-icon name="exit" />退出登录</button>
        </div>
      </header>
      <main class="home-main">
        <slot-manager v-if="staff.role === 'ADMIN'" :token="staff.token" @expired="signOut" />
        <doctor-appointments v-else :token="staff.token" @expired="signOut" />
      </main>
    </template>
  </div>
</template>

<script>
import { loginStaff } from './api'
import SlotManager from './SlotManager.vue'
import DoctorAppointments from './DoctorAppointments.vue'

const usernameKey = 'clinic-staff-username'

// 从员工登录响应读取角色，决定展示排班还是接诊页面。
const staffHomes = {
  ADMIN: { title: '管理员工作台' },
  DOCTOR: { title: '医生工作台' }
}

export default {
  components: { SlotManager, DoctorAppointments },
  data() {
    let username = ''
    try { username = localStorage.getItem(usernameKey) || '' } catch { /* 禁用存储时仍可登录 */ }
    return { staff: null, username, password: '', error: '', pending: false, remember: !!username, reveal: false, help: false }
  },
  computed: {
    home() {
      return this.staff && staffHomes[this.staff.role]
    }
  },
  methods: {
    forgetIfUnchecked() {
      if (!this.remember) {
        try { localStorage.removeItem(usernameKey) } catch { /* 存储不可用 */ }
      }
    },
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
        if (this.remember) {
          try { localStorage.setItem(usernameKey, this.username) } catch { /* 仅记住工号，保存失败不影响登录 */ }
        }
        this.help = this.reveal = false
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
      if (!this.remember) this.username = ''
      this.error = message
    }
  }
}
</script>

<style>
.login-main {
  min-height: 100vh;
  min-height: 100svh;
  display: grid;
  grid-template-columns: minmax(0, 1fr) max(43%, 490px);
  background: white;
}
.scenery {
  padding: clamp(32px, 4.4vw, 88px);
  position: relative;
  isolation: isolate;
  overflow: hidden;
  background: linear-gradient(135deg, #edf7ff, #cee8ff 85%);
}
.scenery::before {
  content: "";
  position: absolute;
  inset: auto 0 0;
  height: 78%;
  background: url("./assets/hospital.jpg") 55% bottom / cover no-repeat;
  mask-image: linear-gradient(175deg, transparent 13%, #000 35%);
  z-index: -1;
}
.welcome {
  margin-top: clamp(36px, 9vh, 160px);
  font-size: clamp(38px, 4vw, 76px);
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: .04em;
  color: #102c57;
}
.welcome svg { width: 1.8em; height: .84em; margin-left: .3em; vertical-align: -.05em; color: var(--blue); }
.welcome p {
  margin: 18px 0 0;
  color: #3e597d;
  font-size: clamp(15px, 1.25vw, 23px);
  display: flex;
  align-items: center;
  gap: .95em;
  font-weight: 400;
  letter-spacing: .08em;
}
.welcome span { width: 4px; height: 4px; border-radius: 50%; background: #7297c5; }
.login-panel { padding: 55px 48px; display: grid; place-items: center; }
.login-content { width: min(100%, 380px); }
.login-content h1 { font-size: 32px; letter-spacing: .03em; }
.subtitle { margin: 10px 0 35px; font-size: 15px; color: var(--muted); }
.login-content .el-form-item { margin-bottom: 21px; }
.login-content .el-form-item__label { font-size: 15px; line-height: 24px; margin-bottom: 9px; font-weight: 600; color: var(--ink); }
.login-content .el-input__inner {
  height: 50px;
  padding-left: 47px;
  padding-right: 45px;
  font-size: 15px;
  border-radius: 10px;
  border-color: #d6dfed;
  color: var(--ink);
}
.login-content .el-input__inner::placeholder { color: #93a1b7; }
.login-content .el-input__inner:hover { border-color: #9eb8ec; }
.login-content .el-input__prefix, .login-content .el-input__suffix {
  display: flex;
  align-items: center;
  color: #8193ae;
}
.login-content .el-input__prefix { left: 16px; }
.login-content .el-input:focus-within .el-input__prefix { color: var(--blue); }
.login-content .el-input__suffix-inner { display: flex; }
.login-content .el-input__suffix { pointer-events: auto; }
.login-content .icon { width: 20px; height: 20px; }
.eye-button { padding: 10px; color: inherit; display: flex; align-items: center; }
.eye-button:hover { color: var(--blue); }
.login-options { display: flex; justify-content: space-between; align-items: center; }
.login-options label { display: flex; align-items: center; gap: 8px; cursor: pointer; color: #50617b; }
.login-options input { margin: 0; width: 16px; height: 16px; accent-color: var(--blue); cursor: pointer; }
.login-options .icon { width: 16px; height: 16px; }
.workspace .el-button.login-button { width: 100%; height: 52px; border-radius: 10px; font-size: 17px; margin-top: 32px; box-shadow: 0 7px 18px #275cf030; }
.login-button .icon { margin-left: 5px; }
.access { display: flex; gap: 7px; justify-content: center; align-items: center; margin-top: 30px; font-size: 13px; color: #71839d; }
.access .icon { width: 16px; height: 16px; }
@media (min-width: 901px) and (max-aspect-ratio: 10/9) {
  .scenery::before { height: 67%; background-position: 63% bottom; }
}
@media (min-width: 901px) and (min-aspect-ratio: 7/4) {
  .welcome { margin-top: 6vh; font-size: clamp(36px, 6.3vh, 70px); }
  .scenery { padding-top: 6vh; }
  .scenery::before { height: clamp(70%, 37vw, 76%); background-position: 50% 34%; }
}
@media (max-width: 900px) {
  .login-main { grid-template-columns: 1fr; grid-template-rows: clamp(180px, 30svh, 325px) auto; }
  .scenery { padding: 28px 7vw; }
  .scenery::before { height: 100%; background-position: 50% 40%; mask-image: linear-gradient(120deg, transparent 14%, #000 60%); }
  .welcome { display: none; }
  .login-panel { align-items: start; border-radius: 22px 22px 0 0; padding: 36px 8vw; margin-top: -19px; background: white; z-index: 1; }
  .login-content h1 { font-size: 26px; }
  .subtitle { margin-bottom: 26px; }
}
@media (max-width: 520px) {
  .scenery::before { mask-image: linear-gradient(165deg, transparent 10%, #000 58%); }
  .scenery .brand { font-size: 19px; }
  .login-panel { padding: 30px 7vw; }
  .access { margin-top: 22px; }
}
</style>
