/**
 * Shell dictionary (owned by F-shell): title bar, navigation, first-run,
 * sync status, reminder toasts and file-import prompts.
 */
export const shell = {
  "zh-CN": {
    "shell.appName": "Nuncio",
    "shell.mail": "邮件",
    "shell.calendar": "日历",
    "shell.people": "联系人",
    "shell.todo": "待办",
    "shell.settings": "设置",

    "shell.newMail": "新邮件",
    "shell.newEvent": "新建事件",
    "shell.newContact": "新建联系人",
    "shell.newTask": "新建任务",
    "shell.newEventUnavailable": "没有可写入的日历，无法新建事件。请先在设置中添加日历。",
    "shell.newContactUnavailable": "没有可写入的通讯录，无法新建联系人。请先在设置中添加通讯录。",

    "shell.toggleRail": "折叠或展开导航",
    "shell.moduleSwitcher": "模块切换",

    "shell.offlineBanner": "当前离线，操作将在恢复连接后自动同步。",
    "shell.offlineRetry": "立即检查",
    "shell.offlineIndicator": "离线",
    "shell.neverSynced": "尚未同步",
    "shell.syncNow": "同步{module}",
    "shell.syncDone": "已同步{module}",
    "shell.syncError": "同步{module}失败",

    "shell.firstRun.title": "欢迎使用 Nuncio",
    "shell.firstRun.subtitle":
      "轻量的邮件、日历、联系人与待办，一个应用全部搞定。",
    "shell.firstRun.addAccount": "添加账户",
    "shell.firstRun.skip": "仅使用本地日历、联系人和待办",
    "shell.firstRun.featureLocal": "数据只在本机与服务商之间流动，没有账号与遥测",
    "shell.firstRun.featureUnified": "合并收件箱、离线操作队列与本地搜索",
    "shell.firstRun.featureModules": "邮件、日历、联系人、待办共用同一套界面",
    "shell.firstRun.privacy": "账户密码保存在本机加密存储中，不会写入数据库或日志。",

    "shell.addAccountDialog.title": "添加账户",
    "shell.addAccountDialog.hint":
      "账户添加向导由设置模块提供；你也可以先在设置中填写服务器信息。",

    "shell.reminder.title": "提醒",
    "shell.reminder.snooze": "10 分钟后提醒",
    "shell.reminder.snoozeHour": "1 小时后提醒",
    "shell.reminder.allDay": "全天",
    "shell.reminder.open": "打开",
    "shell.reminder.dismiss": "关闭提醒",
    "shell.reminder.eventBody": "{time} · {location}",
    "shell.reminder.taskBody": "待办提醒",

    "shell.opFailed.title": "操作失败",
    "shell.opFailed.body": "{description}：{error}",

    "shell.importConfirm": "导入",
    "shell.importIcs.title": "导入日历事件",
    "shell.importIcs.choose": "选择要导入到的日历",
    "shell.importIcs.noCalendarsTitle": "先创建一个日历",
    "shell.importIcs.noCalendars": "没有可用的日历，请先创建一个日历。",
    "shell.importIcs.done": "已导入 {count} 个事件",
    "shell.importIcs.failed": "导入日历事件失败：{message}",

    "shell.importVcf.title": "导入联系人",
    "shell.importVcf.choose": "选择要导入到的通讯录",
    "shell.importVcf.noAddressBooksTitle": "先创建一个通讯录",
    "shell.importVcf.noAddressBooks": "没有可用的通讯录。",
    "shell.importVcf.done": "已导入 {count} 个联系人",
    "shell.importVcf.failed": "导入联系人失败：{message}",

    "shell.webcal.subscribed": "已订阅日历“{name}”",
    "shell.webcal.failed": "订阅日历失败：{message}",

    "shell.openFileFailed": "无法打开文件：{message}",
    "shell.composeFailed": "无法打开撰写窗口：{message}",

    "shell.externalLink.title": "打开外部链接？",
    "shell.externalLink.hint":
      "邮件内容请求打开下面的链接。请确认目标地址后再继续：",
    "shell.externalLink.open": "打开",
    "shell.externalLink.cancel": "取消",
    "shell.externalLink.truncated": "地址过长或包含参数，已缩短显示。",

    "shell.placeholderHint": "“{module}”模块正在接入，界面框架已经就绪。",
    "shell.settingsPlaceholder": "设置面板由设置模块提供。",
    "shell.accountsPlaceholder": "账户管理由设置模块提供。",

    "shell.window.message": "邮件",
    "shell.window.compose": "新邮件",
    "shell.window.close": "关闭窗口",

    "shell.shortcuts.modules": "切换模块",
    "shell.shortcuts.settings": "打开设置",
    "shell.shortcuts.sync": "同步当前模块",
  },
  "en-US": {
    "shell.appName": "Nuncio",
    "shell.mail": "Mail",
    "shell.calendar": "Calendar",
    "shell.people": "People",
    "shell.todo": "To Do",
    "shell.settings": "Settings",

    "shell.newMail": "New mail",
    "shell.newEvent": "New event",
    "shell.newContact": "New contact",
    "shell.newTask": "New task",
    "shell.newEventUnavailable": "No writable calendar, so an event cannot be created. Add a calendar in Settings first.",
    "shell.newContactUnavailable": "No writable address book, so a contact cannot be created. Add an address book in Settings first.",

    "shell.toggleRail": "Collapse or expand navigation",
    "shell.moduleSwitcher": "Modules",

    "shell.offlineBanner": "You are offline. Changes will sync when the connection returns.",
    "shell.offlineRetry": "Check now",
    "shell.offlineIndicator": "Offline",
    "shell.neverSynced": "Not synced yet",
    "shell.syncNow": "Sync {module}",
    "shell.syncDone": "{module} synced",
    "shell.syncError": "Could not sync {module}",

    "shell.firstRun.title": "Welcome to Nuncio",
    "shell.firstRun.subtitle":
      "Mail, calendar, contacts and to-dos in one lightweight app.",
    "shell.firstRun.addAccount": "Add account",
    "shell.firstRun.skip": "Use local calendar, contacts and to-dos only",
    "shell.firstRun.featureLocal":
      "Your data only travels between this device and your providers — no accounts, no telemetry",
    "shell.firstRun.featureUnified":
      "Unified inbox, offline operation queue and local search",
    "shell.firstRun.featureModules":
      "Mail, calendar, contacts and to-dos share one consistent interface",
    "shell.firstRun.privacy":
      "Passwords are stored in encrypted local storage and never written to the database or logs.",

    "shell.addAccountDialog.title": "Add account",
    "shell.addAccountDialog.hint":
      "The account wizard is provided by the settings module; you can also enter server details in Settings.",

    "shell.reminder.title": "Reminder",
    "shell.reminder.snooze": "Snooze 10 minutes",
    "shell.reminder.snoozeHour": "Snooze 1 hour",
    "shell.reminder.allDay": "All day",
    "shell.reminder.open": "Open",
    "shell.reminder.dismiss": "Dismiss reminder",
    "shell.reminder.eventBody": "{time} · {location}",
    "shell.reminder.taskBody": "Task reminder",

    "shell.opFailed.title": "Operation failed",
    "shell.opFailed.body": "{description}: {error}",

    "shell.importConfirm": "Import",
    "shell.importIcs.title": "Import calendar events",
    "shell.importIcs.choose": "Choose the calendar to import into",
    "shell.importIcs.noCalendarsTitle": "Create a calendar first",
    "shell.importIcs.noCalendars": "There are no calendars yet. Create one first.",
    "shell.importIcs.done": "Imported {count} events",
    "shell.importIcs.failed": "Could not import calendar events: {message}",

    "shell.importVcf.title": "Import contacts",
    "shell.importVcf.choose": "Choose the address book to import into",
    "shell.importVcf.noAddressBooksTitle": "Create an address book first",
    "shell.importVcf.noAddressBooks": "There are no address books.",
    "shell.importVcf.done": "Imported {count} contacts",
    "shell.importVcf.failed": "Could not import contacts: {message}",

    "shell.webcal.subscribed": "Subscribed to “{name}”",
    "shell.webcal.failed": "Could not subscribe to the calendar: {message}",

    "shell.openFileFailed": "Could not open the file: {message}",
    "shell.composeFailed": "Could not open the compose window: {message}",

    "shell.externalLink.title": "Open external link?",
    "shell.externalLink.hint":
      "The message wants to open the following link. Check the destination before continuing:",
    "shell.externalLink.open": "Open",
    "shell.externalLink.cancel": "Cancel",
    "shell.externalLink.truncated": "The address was shortened for readability.",

    "shell.placeholderHint": "The “{module}” module is being connected; the shell around it is ready.",
    "shell.settingsPlaceholder": "The settings panel is provided by the settings module.",
    "shell.accountsPlaceholder": "Account management is provided by the settings module.",

    "shell.window.message": "Message",
    "shell.window.compose": "New message",
    "shell.window.close": "Close window",

    "shell.shortcuts.modules": "Switch modules",
    "shell.shortcuts.settings": "Open settings",
    "shell.shortcuts.sync": "Sync current module",
  },
} as const;
