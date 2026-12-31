export const GILDED_AGE_SCRIPT_ID = 'the-gilded-age';
export const GILDED_AGE_VERSION = 'v1.0.0';

export interface CoreCharacter {
  characterId: string;
  name: string;
  nameZh: string;
  group: string;
  groupZh: string;
  role: string;
  logline: string;
  entryNodeId: string;
  stillUrl: string;
  visualNote: string;
}

const group = (
  characterId: string,
  name: string,
  nameZh: string,
  groupName: string,
  groupZh: string,
  logline: string,
): CoreCharacter => ({
  characterId,
  name,
  nameZh,
  group: groupName,
  groupZh,
  role: 'Playable core character',
  logline,
  entryNodeId: `${characterId}-01`,
  stillUrl: `/media/characters/${characterId}.webp`,
  visualNote: '2D literary adaptation study · 1870s wardrobe · no HBO series elements',
});

const HAWKINS = 'Hawkins family & fate';
const HAWKINS_ZH = 'Hawkins 家庭与命运线';
const SELLERS = 'Sellers, speculation & Boswell romance';
const SELLERS_ZH = 'Sellers 投机家庭与 Boswell 爱情线';
const POLITICS = 'Washington politics & lobbying';
const POLITICS_ZH = '华盛顿政治腐败与国会游说线';
const TRIAL = 'Selby, the trial & the lecture circuit';
const TRIAL_ZH = 'Selby 创伤、谋杀审判与演讲经纪线';
const YOUTH = 'Youth, medicine & emotional entanglements';
const YOUTH_ZH = '青年成长、医学与三角情感线';
const BOLTON = 'Bolton industry, railways & speculation';
const BOLTON_ZH = 'Bolton 实业家庭、铁路承包与投机网络线';

/** Source-derived roster: 26 characters, seven A/B decision nodes each. */
export const CORE_CHARACTERS = [
  group('laura-hawkins', 'Laura Hawkins', '劳拉·霍金斯', HAWKINS, HAWKINS_ZH, 'An adopted daughter turns a hidden name into a fight for identity, agency, and survival.'),
  group('washington-hawkins', 'Washington Hawkins', '华盛顿·霍金斯', HAWKINS, HAWKINS_ZH, 'A family’s hopes collide with land speculation, political promises, and the price of ambition.'),
  group('mrs-hawkins', 'Mrs. Hawkins', '南希·霍金斯', HAWKINS, HAWKINS_ZH, 'A mother holds a household together while every fortune seems to depend on one more risk.'),
  group('silas-hawkins', 'Silas Hawkins', '赛拉斯·霍金斯', HAWKINS, HAWKINS_ZH, 'A father’s Tennessee land becomes both an inheritance and an impossible dream.'),
  group('henry-clay-hawkins', 'Henry Clay Hawkins', '亨利·克莱·霍金斯', SELLERS, SELLERS_ZH, 'An adopted son chooses honest work and family duty over the era’s easiest promises.'),
  group('beriah-sellers', 'Beriah Sellers', '贝里亚·塞勒斯上校', SELLERS, SELLERS_ZH, 'An irrepressible dreamer can always see millions—until the people around him pay the bill.'),
  group('polly-sellers', 'Mrs. Polly Sellers', '波莉·塞勒斯', SELLERS, SELLERS_ZH, 'Behind every grand scheme, a wife fights to preserve dignity, food, and a workable future.'),
  group('general-boswell', 'General Boswell', '博斯韦尔将军', SELLERS, SELLERS_ZH, 'A cautious father learns that prudence offers little shelter from a speculative age.'),
  group('louise-boswell', 'Louise Boswell', '路易丝·博斯韦尔', SELLERS, SELLERS_ZH, 'Love becomes a test of financial judgment, candor, and a woman’s right to choose her future.'),
  group('abner-dilworthy', 'Abner Dilworthy', '阿布纳·迪尔沃西', POLITICS, POLITICS_ZH, 'A senator builds a machine of favors, public virtue, and private debts—and tries to escape its reckoning.'),
  group('buckstone', 'Hon. Mr. Buckstone', '巴克斯通议员', POLITICS, POLITICS_ZH, 'Vanity and institutional habit draw a respectable legislator into the lobbyists’ inner room.'),
  group('trollop', 'Hon. Mr. Trollop', '特罗洛普议员', POLITICS, POLITICS_ZH, 'An opponent must decide whether to resist the machine, expose it, or become one of its parts.'),
  group('noble', 'Mr. Noble', '诺布尔议员', POLITICS, POLITICS_ZH, 'A political investigation tests the difference between a dramatic revelation and durable reform.'),
  group('george-selby', 'George Selby', '乔治·塞尔比上校', TRIAL, TRIAL_ZH, 'A charming officer builds new lies over old betrayals until there is nowhere left to retreat.'),
  group('braham', 'Mr. Braham', '布拉汉姆律师', TRIAL, TRIAL_ZH, 'A theatrical defense lawyer turns trauma into courtroom drama—and faces the ethical cost of victory.'),
  group('mcflinn', 'Mr. McFlinn', '麦克弗林检察官', TRIAL, TRIAL_ZH, 'A prosecutor weighs public anger, evidence, and the limits of what a verdict can repair.'),
  group('griller', 'J. Adolphe Griller', 'J·阿道夫·格里勒', TRIAL, TRIAL_ZH, 'A lecture promoter packages private suffering for sale, then discovers the audience cannot be managed.'),
  group('henry-brierly', 'Henry “Harry” Brierly', '亨利·“哈里”·布赖尔利', YOUTH, YOUTH_ZH, 'A charming speculator moves between western dreams and Washington influence, rarely paying his own debts.'),
  group('philip-sterling', 'Philip Sterling', '菲利普·斯特林', YOUTH, YOUTH_ZH, 'A young professional searches for honest work, courage, and love in a compromised economy.'),
  group('ruth-bolton', 'Ruth Bolton', '露丝·博尔顿', YOUTH, YOUTH_ZH, 'A determined medical student claims a working life beyond the futures her family imagines for her.'),
  group('alice-montague', 'Alice Montague', '艾丽斯·蒙塔古', YOUTH, YOUTH_ZH, 'A perceptive confidante turns restraint and private feeling into an independent public life.'),
  group('eli-bolton', 'Eli Bolton', '伊莱·博尔顿', BOLTON, BOLTON_ZH, 'An open-minded father’s trust in partners and guarantees puts the family home at risk.'),
  group('margaret-bolton', 'Margaret Bolton', '玛格丽特·博尔顿', BOLTON, BOLTON_ZH, 'A mother moves from control to support as her daughter’s vocation and the family fortune are tested.'),
  group('duff-brown', 'Duff Brown', '达夫·布朗', BOLTON, BOLTON_ZH, 'A contractor who knows every local rule must decide when profitable connections become complicity.'),
  group('mr-bigler', 'Mr. Bigler', '比格勒', BOLTON, BOLTON_ZH, 'A genial borrower turns other people’s confidence into leverage until the guarantees come due.'),
  group('small', 'Mr. Small', '斯莫尔', BOLTON, BOLTON_ZH, 'A bill broker and go-between looks for a way out when the speculative network begins to collapse.'),
] as const satisfies readonly CoreCharacter[];

export type CoreCharacterId = (typeof CORE_CHARACTERS)[number]['characterId'];

export function findCoreCharacter(characterId: string): CoreCharacter | undefined {
  return CORE_CHARACTERS.find((character) => character.characterId === characterId);
}
