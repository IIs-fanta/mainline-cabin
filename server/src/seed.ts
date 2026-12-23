import type { Config } from './config.ts';
import { Cabin } from './core.ts';
import type { Db } from './db.ts';

/** 全部为虚构内容，仅用于体验界面。通过正式业务逻辑写入，因此也遵守主线上限 */
export function seedDemo(db: Db, cfg: Config) {
  if (db.get('SELECT 1 x FROM projects')) throw new Error('已经有项目数据，不再写入示例');
  const u = db.all('SELECT id FROM users ORDER BY id').map((r) => r.id as number);
  if (u.length !== 3) throw new Error('请先运行 init 创建账号');
  const [a, b, c] = u as [number, number, number];
  let clock = Date.now() - 12 * 86_400_000;
  const step = (h = 1) => (clock += h * 3_600_000);
  const at = (hoursAgo: number) => (clock = Date.now() - hoursAgo * 3_600_000);
  const cabin = new Cabin(db, cfg, () => clock);
  const M = (...t: (string | [string, number])[]) => t.map((x) => (Array.isArray(x) ? { title: x[0], weight: x[1] } : { title: x }));
  const make = (by: number, o: Record<string, unknown>) => (step(), cabin.createProject(o, by) as any);
  const tick = (m: any, by: number) => cabin.updateMilestone(m.id, { version: 1, done: true }, by);

  db.tx(() => {
    const tide = make(a, {
      title: '潮汐天气台', kind: 'main', lead_id: a, member_ids: [b, c], summary: '给海边露营者看的潮汐与风浪提醒',
      done_def: '五个海滩的数据连续七天准确更新；手机上能独立完成查询；三位朋友实际用过一次。', next_action: '把风浪预警阈值接进海滩详情页',
      milestones: M('确认五个海滩', '数据来源验证', ['查询页面可用', 2], ['风浪预警生效', 2], '七天稳定运行', '三位朋友试用'),
      links: [{ label: '潮汐基础知识', url: 'https://en.wikipedia.org/wiki/Tide' }],
    });
    const print = make(b, {
      title: '旧书标签机', kind: 'main', lead_id: b, member_ids: [c], summary: '扫一下书脊就能打印分类标签',
      done_def: '连续打印一百张无错位，书架整理完一整面墙。', next_action: '校准标签纸的左右边距',
      milestones: M('标签版式定稿', '扫码识别可用', '打印机连通', '百张连续打印', '整面书墙完成'),
    });
    const garden = make(c, {
      title: '阳台浇水盒', kind: 'main', lead_id: c, member_ids: [a], summary: '出差两周植物也不会枯',
      done_def: '完整运行十四天，缺水时有提醒，断电后能自行恢复。', next_action: '更换漏水的二号水泵接头',
      milestones: M('湿度传感器校准', '水泵控制稳定', ['十四天无人测试', 2], '断电恢复验证'),
    });
    const alert = make(b, { title: '风浪阈值校准', lead_id: b, member_ids: [a], summary: '用历史数据确定什么时候该提醒', done_def: '回放三十天记录，漏报为零、误报不超过三次。', next_action: '回放八月的十天记录', milestones: M('收集历史记录', '回放脚本可用', '阈值定稿') });
    const photo = make(c, { title: '海滩实拍素材', lead_id: c, summary: '给五个海滩各拍一组现场照片', next_action: '周末去第一处海滩', milestones: M('拍摄清单', '十张照片入库') });
    const radio = make(a, { title: '厨房电台', lead_id: a, member_ids: [b], summary: '做饭时自动播放故事的小音箱', next_action: '选一块旧音箱外壳', milestones: M('外壳选型', '自动播放可用', '连续一周测试') });
    make(b, { title: '周末菜单转盘', lead_id: b, summary: '解决周六中午吃什么', next_action: '先收集二十道菜' });
    const film = make(c, { title: '胶片扫描架', lead_id: c, member_ids: [a], summary: '把老底片数字化的简易支架', next_action: '打印第二版卡槽', milestones: M('支架成型', '光源均匀', '三卷实测') });
    const memo = make(b, { title: '便签整理脚本', lead_id: b, summary: '把散落的便签合并成一份清单', milestones: M('解析便签', '去重', '全量合并') });
    const sign = make(a, { title: '门口天气牌', lead_id: a, summary: '出门前看一眼要不要带伞', milestones: M('墨水屏点亮') });

    at(200); tick(tide.milestones[0], a); step(5); tick(memo.milestones[0], b); step(9); tick(tide.milestones[1], c); step(14); tick(memo.milestones[1], b);
    step(6); tick(memo.milestones[2], b); step(); cabin.complete(memo.id, { note: '三百一十二条便签全部合并，抽查三十条无丢失。' }, b);
    step(20); cabin.drop(sign.id, { reason: '墨水屏到货要两个月，先放一放' }, a);
    at(130); tick(print.milestones[0], b); step(10); tick(alert.milestones[0], b); step(8); tick(film.milestones[0], c);
    at(90); tick(garden.milestones[0], c); step(12); tick(print.milestones[1], c); step(18); tick(tide.milestones[2], a);
    at(40); tick(garden.milestones[1], c); step(6); tick(alert.milestones[1], b); step(4); tick(photo.milestones[0], c);
    at(30); cabin.updateProject(print.id, { version: (cabin.projectDetail(print.id).project as any).version, blocker: '标签纸供应商发错尺寸，等待换货' }, b);
    at(26); cabin.demote(print.id, { reason: '标签纸要等一周，先让风浪阈值顶上', replace_with_id: alert.id }, b);
    void radio;

    const branch = (id: string, parent: string, text: string, state = 'idea', note = '') =>
      ({ id, parent, text, state, note, collapsed: false });
    cabin.saveMap(tide.id, { version: 0, doc: { nodes: [
      ...cabin.projectMap(tide.id).doc.nodes,
      branch('data', 'root', '潮汐数据源', 'chosen'),
      branch('alarm', 'root', '风浪提醒'),
      branch('cache', 'root', '离线查询'),
      branch('view', 'root', '海滩详情', 'chosen'),
      branch('a', 'data', '接入 A 接口', 'chosen', '先试跑七天，记录缺失时段。'),
      branch('b', 'data', '备用 B 接口'),
      branch('push', 'alarm', '出发前提醒', 'chosen'),
      branch('sms', 'alarm', '短信通知', 'dropped', '暂不收集手机号码。'),
      branch('day', 'cache', '保留当天预报'),
      branch('chart', 'view', '绘制潮位曲线', 'chosen'),
      branch('table', 'view', '逐时列表'),
    ] } }, a);

    const ideas: [number, string, string][] = [
      [a, '会发光的行李牌', '取行李时按一下手机，自己的箱子就亮起来。先确认机场是否允许。'], [b, '用声音找钥匙', '拍两下手，钥匙回应一声。'],
      [c, '给猫的日出灯', '灯光慢慢亮起，让猫别在五点叫我。'], [a, '可以折叠的画架', '塞进双肩包，十秒撑开。'], [b, '雨天路线图', '只走有屋檐的路。先画公司到地铁站这一段。'],
      [c, '老照片配音', '让家里长辈对着照片讲故事，声音和照片存在一起。'], [a, '冰箱剩菜倒计时', '贴一张标签就开始计时。'], [b, '安静程度地图', '标记城市里适合发呆的地方。'],
      [c, '自动翻谱器', '踩一下脚踏板翻一页。'], [a, '一页纸家庭日报', '每天早上打印一张，只有天气、日程和一句话。'], [b, '借书提醒书签', ''],
      [c, '窗台气味日记', '记录每个季节打开窗户时的味道。'], [a, '共享工具墙', '邻居之间借电钻。'], [b, '手摇充电台灯', '停电时也有光。'], [c, '迷你温室监测', '和浇水盒共用传感器？先等浇水盒做完。'],
    ];
    at(70);
    const made = ideas.map(([by, title, body]) => (step(3.2), cabin.createIdea({ title, body, links: [] }, by) as any));
    cabin.favIdea(made[5].id, { fav: true }, a); cabin.favIdea(made[5].id, { fav: true }, b); cabin.favIdea(made[2].id, { fav: true }, a);
    cabin.favIdea(made[9].id, { fav: true }, b); cabin.favIdea(made[9].id, { fav: true }, c); cabin.favIdea(made[9].id, { fav: true }, a);

    const notes: [number, string, string, string, string][] = [
      [a, 'https://developer.mozilla.org/zh-CN/docs/Web/API/View_Transition_API', '视图过渡 API', '页面切换动画可以直接用这个，不用引入动画库。', '前端'],
      [b, 'https://www.sqlite.org/wal.html', 'SQLite 的 WAL 模式', '读写可以同时进行，小项目用一个数据库文件就够了。', '后端'],
      [c, 'https://docs.espressif.com/projects/esp-idf/zh_CN/latest/esp32/', 'ESP32 官方文档', '浇水盒的主控，休眠电流那一节要细看。', '硬件'],
      [a, 'https://en.wikipedia.org/wiki/Tide', '潮汐是怎么形成的', '天气台的科普文案可以参考这里的示意图。', '资料'],
      [c, 'https://www.home-assistant.io/integrations/mqtt/', 'Home Assistant 的 MQTT 集成', '以后浇水盒可以接进家里的面板。', '硬件'],
      [b, 'https://web.dev/articles/offline-cookbook', '离线应用的缓存策略', '标签机的手机端断网时该怎么处理，这篇讲得很清楚。', '前端'],
      [a, 'https://www.raspberrypi.com/documentation/', '树莓派文档', '厨房电台可能用 Zero 2 W。', '硬件'],
      [b, 'https://github.com/topics/e-ink', '墨水屏相关的开源项目', '门口天气牌拿回来时先看看别人怎么做的。', '灵感'],
    ];
    at(60);
    for (const [by, url, title, body, tag] of notes) { step(5); cabin.createNote({ url, title, body, tag }, by); }

    at(9);
    const say = (by: number, o: Record<string, unknown>) => (step(0.8), cabin.post(o, by) as any);
    const top = say(a, { scope: 'board', body: '这周只盯三件事：风浪阈值、十四天无人测试、潮汐查询页。其他想法先丢进灵感库。' });
    cabin.pin(top.id, { pinned: true }, a);
    say(c, { scope: 'project', project_id: garden.id, body: '二号水泵接头还在渗水，明天换成铜的试试。' });
    say(b, { scope: 'project', project_id: print.id, body: '供应商答应补发，预计后天到。这两天我先去推进阈值校准。' });
    const q = say(c, { scope: 'board', project_id: tide.id, body: '试用的三位朋友我来约，大家有推荐的人选吗？' });
    say(a, { scope: 'board', parent_id: q.id, body: '可以找常去东边海滩的那位，经验很丰富。' });
    say(b, { scope: 'idea', idea_id: made[14].id, body: '同意先等浇水盒收尾，传感器代码以后可以直接复用。' });
  });
}
