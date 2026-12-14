// Shared zero-dependency search helper for /db (used by both _worker.js and browser).
// Supports:
//   - Folder names, slugs, short codes, venues, and date tokens
//   - Mandarin/Hanzi -> Pinyin search (spaced, compact, initials, common polyphones)
//     via V8/ICU built-in `zh-CN-u-co-pinyin` collation
//   - Contact usernames (with or without leading `@`) and phone/WhatsApp numbers
//     (ignoring spaces/dashes/parens and normalizing +62 / 62 / 08 / 8 prefixes)

const CJK_RE = /[\u3400-\u9fff]/;

// Lowest-weight tone-1 / CLDR boundary characters ordered strictly by
// `Intl.Collator('zh-CN-u-co-pinyin')`.
const PINYIN_BOUNDARIES = [
  ['a', '阿'], ['ai', '哎'], ['an', '安'], ['ang', '肮'], ['ao', '凹'],
  ['ba', '八'], ['bai', '掰'], ['ban', '扳'], ['bang', '邦'], ['bao', '包'], ['bei', '杯'], ['ben', '奔'], ['beng', '崩'], ['bi', '逼'], ['bian', '边'], ['biao', '标'], ['bie', '憋'], ['bin', '宾'], ['bing', '冰'], ['bo', '拨'], ['bu', '逋'],
  ['ca', '擦'], ['cai', '猜'], ['can', '参'], ['cang', '仓'], ['cao', '操'], ['ce', '册'], ['cen', '岑'], ['ceng', '层'], ['cha', '叉'], ['chai', '拆'], ['chan', '掺'], ['chang', '昌'], ['chao', '抄'], ['che', '车'], ['chen', '抻'], ['cheng', '撑'], ['chi', '吃'], ['chong', '充'], ['chou', '抽'], ['chu', '出'], ['chuai', '揣'], ['chuan', '川'], ['chuang', '窗'], ['chui', '吹'], ['chun', '春'], ['chuo', '戳'], ['ci', '疵'], ['cong', '匆'], ['cou', '凑'], ['cu', '粗'], ['cuan', '汆'], ['cui', '崔'], ['cun', '村'], ['cuo', '搓'],
  ['da', '哒'], ['dai', '呆'], ['dan', '丹'], ['dang', '当'], ['dao', '刀'], ['de', '得'], ['den', '扽'], ['deng', '登'], ['di', '低'], ['dia', '嗲'], ['dian', '掂'], ['diao', '刁'], ['die', '爹'], ['ding', '丁'], ['diu', '丢'], ['dong', '东'], ['dou', '都'], ['du', '嘟'], ['duan', '端'], ['dui', '堆'], ['dun', '吨'], ['duo', '多'],
  ['e', '妸'], ['ei', '诶'], ['en', '恩'], ['eng', '鞥'], ['er', '儿'],
  ['fa', '发'], ['fan', '帆'], ['fang', '方'], ['fei', '飞'], ['fen', '分'], ['feng', '风'], ['fou', '否'], ['fu', '夫'],
  ['ga', '嘎'], ['gai', '该'], ['gan', '干'], ['gang', '刚'], ['gao', '高'], ['ge', '哥'], ['gei', '给'], ['gen', '根'], ['geng', '更'], ['gong', '工'], ['gou', '勾'], ['gu', '估'], ['gua', '瓜'], ['guai', '乖'], ['guan', '关'], ['guang', '光'], ['gui', '归'], ['gun', '衮'], ['guo', '呙'],
  ['ha', '哈'], ['hai', '嗨'], ['han', '憨'], ['hang', '夯'], ['hao', '蒿'], ['he', '呵'], ['hei', '黑'], ['hen', '痕'], ['heng', '亨'], ['hong', '轰'], ['hou', '齁'], ['hu', '呼'], ['hua', '花'], ['huai', '怀'], ['huan', '欢'], ['huang', '荒'], ['hui', '灰'], ['hun', '昏'], ['huo', '豁'],
  ['ji', '几'], ['jia', '加'], ['jian', '尖'], ['jiang', '江'], ['jiao', '交'], ['jie', '阶'], ['jin', '巾'], ['jing', '京'], ['jiong', '窘'], ['jiu', '纠'], ['ju', '居'], ['juan', '捐'], ['jue', '撅'], ['jun', '军'],
  ['ka', '咖'], ['kai', '开'], ['kan', '刊'], ['kang', '康'], ['kao', '尻'], ['ke', '科'], ['kei', '尅'], ['ken', '肯'], ['keng', '坑'], ['kong', '空'], ['kou', '抠'], ['ku', '枯'], ['kua', '夸'], ['kuai', '快'], ['kuan', '宽'], ['kuang', '筐'], ['kui', '亏'], ['kun', '昆'], ['kuo', '扩'],
  ['la', '拉'], ['lai', '来'], ['lan', '兰'], ['lang', '啷'], ['lao', '捞'], ['le', '勒'], ['lei', '雷'], ['leng', '楞'], ['li', '哩'], ['lia', '俩'], ['lian', '连'], ['liang', '良'], ['liao', '撩'], ['lie', '列'], ['lin', '拎'], ['ling', '伶'], ['liu', '溜'], ['long', '龙'], ['lou', '搂'], ['lu', '噜'], ['lv', '驴'], ['luan', '峦'], ['lve', '略'], ['lun', '抡'], ['luo', '啰'],
  ['ma', '妈'], ['mai', '埋'], ['man', '蛮'], ['mang', '忙'], ['mao', '猫'], ['me', '么'], ['mei', '眉'], ['men', '闷'], ['meng', '蒙'], ['mi', '咪'], ['mian', '眠'], ['miao', '喵'], ['mie', '咩'], ['min', '民'], ['ming', '名'], ['miu', '谬'], ['mo', '摸'], ['mou', '谋'], ['mu', '母'],
  ['na', '拿'], ['nai', '乃'], ['nan', '男'], ['nang', '囊'], ['nao', '孬'], ['ne', '呢'], ['nei', '内'], ['nen', '嫩'], ['neng', '能'], ['ni', '妮'], ['nian', '拈'], ['niang', '娘'], ['niao', '鸟'], ['nie', '捏'], ['nin', '您'], ['ning', '宁'], ['niu', '妞'], ['nong', '农'], ['nou', '耨'], ['nu', '奴'], ['nv', '女'], ['nuan', '暖'], ['nve', '虐'], ['nuo', '挪'],
  ['o', '哦'], ['ou', '欧'],
  ['pa', '趴'], ['pai', '拍'], ['pan', '潘'], ['pang', '乓'], ['pao', '抛'], ['pei', '胚'], ['pen', '喷'], ['peng', '烹'], ['pi', '批'], ['pian', '偏'], ['piao', '飘'], ['pie', '撇'], ['pin', '拼'], ['ping', '乒'], ['po', '坡'], ['pou', '剖'], ['pu', '扑'],
  ['qi', '七'], ['qia', '掐'], ['qian', '千'], ['qiang', '枪'], ['qiao', '敲'], ['qie', '切'], ['qin', '亲'], ['qing', '青'], ['qiong', '穹'], ['qiu', '丘'], ['qu', '区'], ['quan', '圈'], ['que', '缺'], ['qun', '群'],
  ['ran', '然'], ['rang', '嚷'], ['rao', '饶'], ['re', '惹'], ['ren', '人'], ['reng', '扔'], ['ri', '日'], ['rong', '容'], ['rou', '揉'], ['ru', '如'], ['ruan', '软'], ['rui', '锐'], ['run', '闰'], ['ruo', '若'],
  ['sa', '撒'], ['sai', '腮'], ['san', '三'], ['sang', '桑'], ['sao', '骚'], ['se', '色'], ['sen', '森'], ['seng', '僧'], ['sha', '沙'], ['shai', '筛'], ['shan', '山'], ['shang', '商'], ['shao', '烧'], ['she', '奢'], ['shei', '谁'], ['shen', '申'], ['sheng', '升'], ['shi', '尸'], ['shou', '收'], ['shu', '书'], ['shua', '刷'], ['shuai', '衰'], ['shuan', '栓'], ['shuang', '双'], ['shui', '水'], ['shun', '顺'], ['shuo', '说'], ['si', '司'], ['song', '松'], ['sou', '搜'], ['su', '苏'], ['suan', '酸'], ['sui', '虽'], ['sun', '孙'], ['suo', '缩'],
  ['ta', '他'], ['tai', '胎'], ['tan', '摊'], ['tang', '汤'], ['tao', '涛'], ['te', '特'], ['teng', '疼'], ['ti', '梯'], ['tian', '天'], ['tiao', '挑'], ['tie', '贴'], ['ting', '厅'], ['tong', '通'], ['tou', '偷'], ['tu', '突'], ['tuan', '湍'], ['tui', '推'], ['tun', '吞'], ['tuo', '托'],
  ['wa', '挖'], ['wai', '歪'], ['wan', '弯'], ['wang', '汪'], ['wei', '威'], ['wen', '温'], ['weng', '翁'], ['wo', '窝'], ['wu', '乌'],
  ['xi', '西'], ['xia', '瞎'], ['xian', '先'], ['xiang', '香'], ['xiao', '枭'], ['xie', '些'], ['xin', '心'], ['xing', '星'], ['xiong', '兄'], ['xiu', '修'], ['xu', '虚'], ['xuan', '宣'], ['xue', '靴'], ['xun', '勋'],
  ['ya', '丫'], ['yan', '烟'], ['yang', '央'], ['yao', '腰'], ['ye', '耶'], ['yi', '一'], ['yin', '音'], ['ying', '英'], ['yo', '哟'], ['yong', '拥'], ['you', '优'], ['yu', '淤'], ['yuan', '冤'], ['yue', '约'], ['yun', '晕'],
  ['za', '匝'], ['zai', '灾'], ['zan', '咱'], ['zang', '脏'], ['zao', '遭'], ['ze', '则'], ['zei', '贼'], ['zen', '怎'], ['zeng', '增'], ['zha', '渣'], ['zhai', '摘'], ['zhan', '占'], ['zhang', '张'], ['zhao', '招'], ['zhe', '遮'], ['zhei', '这'], ['zhen', '真'], ['zheng', '争'], ['zhi', '之'], ['zhong', '中'], ['zhou', '周'], ['zhu', '朱'], ['zhua', '抓'], ['zhuai', '拽'], ['zhuan', '专'], ['zhuang', '装'], ['zhui', '追'], ['zhun', '准'], ['zhuo', '桌'], ['zi', '孜'], ['zong', '宗'], ['zou', '邹'], ['zu', '租'], ['zuan', '钻'], ['zui', '嘴'], ['zun', '尊'], ['zuo', '作'],
];

// Common Chinese surname & given-name polyphones where the everyday name reading
// differs from or complements the default ICU collation reading.
const PINYIN_POLYPHONES = {
  '曾': ['zeng', 'ceng'],
  '沈': ['shen', 'chen'],
  '柏': ['bo', 'bai'],
  '区': ['ou', 'qu'], '區': ['ou', 'qu'],
  '查': ['zha', 'cha'],
  '解': ['xie', 'jie'],
  '单': ['shan', 'dan'], '單': ['shan', 'dan'],
  '仇': ['qiu', 'chou'],
  '朴': ['piao', 'pu'], '樸': ['piao', 'pu'],
  '乐': ['yue', 'le'], '樂': ['yue', 'le'],
  '长': ['chang', 'zhang'], '長': ['chang', 'zhang'],
  '朝': ['chao', 'zhao'],
  '盛': ['sheng', 'cheng'],
  '盖': ['ge', 'gai'], '蓋': ['ge', 'gai'],
  '重': ['chong', 'zhong'],
  '吕': ['lv', 'lu'], '呂': ['lv', 'lu'],
  '女': ['nv', 'nu'],
  '佛': ['fo', 'fu'],
};

let cachedCollator = undefined;
const charPinyinCache = new Map();

function getPinyinCollator() {
  if (cachedCollator !== undefined) return cachedCollator;
  try {
    cachedCollator = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
      ? new Intl.Collator('zh-CN-u-co-pinyin')
      : null;
  } catch {
    cachedCollator = null;
  }
  return cachedCollator;
}

export function hanziCharToPinyin(ch) {
  if (!ch || !CJK_RE.test(ch)) return [];
  const cached = charPinyinCache.get(ch);
  if (cached) return cached;

  let result = [];
  if (PINYIN_POLYPHONES[ch]) {
    result = PINYIN_POLYPHONES[ch];
  } else {
    const collator = getPinyinCollator();
    if (collator && collator.compare(ch, PINYIN_BOUNDARIES[0][1]) >= 0) {
      let lo = 0;
      let hi = PINYIN_BOUNDARIES.length - 1;
      let ans = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (collator.compare(PINYIN_BOUNDARIES[mid][1], ch) <= 0) {
          ans = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      const syl = PINYIN_BOUNDARIES[ans][0];
      result = syl.includes('v') ? [syl, syl.replace('v', 'u')] : [syl];
    }
  }
  if (charPinyinCache.size < 4096) charPinyinCache.set(ch, result);
  return result;
}

/**
 * Generates searchable Pinyin tokens (spaced, compact, initials, plus alternate
 * polyphone readings) for any string containing CJK/Hanzi characters.
 * Returns '' immediately for non-CJK strings.
 */
export function pinyinSearchTokens(value = '') {
  const text = String(value || '');
  if (!text || !CJK_RE.test(text)) return '';

  const runs = text.match(/[\u3400-\u9fff]+/g);
  if (!runs) return '';

  const tokens = new Set();
  for (const run of runs) {
    const primary = [];
    const alt = [];
    let hasAlt = false;
    for (const ch of run) {
      const readings = hanziCharToPinyin(ch);
      if (!readings.length) continue;
      primary.push(readings[0]);
      if (readings.length > 1) {
        alt.push(readings[1]);
        hasAlt = true;
      } else {
        alt.push(readings[0]);
      }
    }
    if (primary.length) {
      tokens.add(primary.join(' '));
      tokens.add(primary.join(''));
      tokens.add(primary.map((s) => s[0]).join(''));
    }
    if (hasAlt && alt.length) {
      tokens.add(alt.join(' '));
      tokens.add(alt.join(''));
      tokens.add(alt.map((s) => s[0]).join(''));
    }
  }
  return [...tokens].join(' ');
}

/**
 * Generates normalized search tokens for a client contact value (Instagram/social
 * handle with or without `@`, or phone/WhatsApp number with or without spaces,
 * dashes, parentheses, `+62`, `62`, or leading `0`).
 */
export function contactSearchTokens(value = '') {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';

  const tokens = new Set([raw]);

  // Handle / username variants (with and without leading `@`)
  const compactHandle = raw.replace(/\s+/g, '');
  if (compactHandle) {
    tokens.add(compactHandle);
    const bare = compactHandle.replace(/^@+/, '');
    if (bare) {
      tokens.add(bare);
      tokens.add(`@${bare}`);
    }
  }

  // Phone / WhatsApp digit variants
  const digits = raw.replace(/\D+/g, '');
  if (digits.length >= 6) {
    tokens.add(digits);
    if (digits.startsWith('62') && digits.length >= 8) {
      const local = digits.slice(2);
      tokens.add(`0${local}`);
      tokens.add(local);
    } else if (digits.startsWith('0') && digits.length >= 7) {
      const local = digits.slice(1);
      tokens.add(`62${local}`);
      tokens.add(local);
    }
  }

  return [...tokens].join(' ');
}

export function buildDbSearchHaystack(parts = [], contacts = []) {
  const segments = [];
  for (const part of (Array.isArray(parts) ? parts : [parts])) {
    const str = String(part ?? '').trim();
    if (!str) continue;
    segments.push(str);
    const py = pinyinSearchTokens(str);
    if (py) segments.push(py);
  }
  for (const contact of (Array.isArray(contacts) ? contacts : [contacts])) {
    const str = String(contact ?? '').trim();
    if (!str) continue;
    const ct = contactSearchTokens(str);
    if (ct) segments.push(ct);
    const py = pinyinSearchTokens(str);
    if (py) segments.push(py);
  }
  return segments.join(' ').toLowerCase();
}

function phoneLikeDigits(term) {
  if (!/^[\d+\s()./-]+$/.test(term)) return '';
  const digits = term.replace(/\D+/g, '');
  return digits.length >= 4 ? digits : '';
}

function matchesSingleTerm(haystack, term) {
  if (!term) return true;
  if (haystack.includes(term)) return true;

  // `@username` typed in search bar when stored without `@` (or vice versa)
  if (term.startsWith('@') && term.length > 1 && haystack.includes(term.slice(1))) {
    return true;
  }

  // Formatted phone fragment (e.g. `0822-6755`, `+62 822`, `822-6755-5557`)
  const digits = phoneLikeDigits(term);
  if (digits) {
    if (haystack.includes(digits)) return true;
    if (digits.startsWith('0') && digits.length >= 5 && haystack.includes(`62${digits.slice(1)}`)) return true;
    if (digits.startsWith('62') && digits.length >= 6 && haystack.includes(`0${digits.slice(2)}`)) return true;
  }
  return false;
}

export function matchesDbSearch(haystack, rawQuery = '') {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return true;
  const hay = String(haystack || '').toLowerCase();
  if (!hay) return false;

  if (hay.includes(q)) return true;

  // Full phone-like query (e.g. `+62 822-6755-5557` or `0822 6755 5557`)
  const fullDigits = phoneLikeDigits(q);
  if (fullDigits && matchesSingleTerm(hay, fullDigits)) return true;

  // Compact space-stripped query (e.g. `cai hui si` matching `caihuisi` or vice versa)
  const terms = q.split(/\s+/).filter(Boolean);
  if (terms.length > 1 && terms.every((t) => matchesSingleTerm(hay, t))) {
    return true;
  }
  if (terms.length === 1) {
    return matchesSingleTerm(hay, terms[0]);
  }
  return false;
}
