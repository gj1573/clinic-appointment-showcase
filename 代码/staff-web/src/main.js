import Vue from 'vue'
import Button from 'element-ui/lib/button'
import Form from 'element-ui/lib/form'
import FormItem from 'element-ui/lib/form-item'
import Input from 'element-ui/lib/input'
import 'element-ui/lib/theme-chalk/base.css'
import 'element-ui/lib/theme-chalk/button.css'
import 'element-ui/lib/theme-chalk/form.css'
import 'element-ui/lib/theme-chalk/form-item.css'
import 'element-ui/lib/theme-chalk/input.css'
import './workspace.css'
import App from './App.vue'
import ClinicIcon from './ClinicIcon.vue'

// 按需注册工作台使用的 Element UI 组件，然后挂载根组件。
Vue.use(Button)
Vue.use(Form)
Vue.use(FormItem)
Vue.use(Input)
Vue.component('ClinicIcon', ClinicIcon)

new Vue({ render: h => h(App) }).$mount('#app')
