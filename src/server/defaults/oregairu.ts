import type { Character, WorkProfile } from "../../shared/schema";

/**
 * 既定の作品プロファイル: やはり俺の青春ラブコメはまちがっている。（俺ガイル）
 *
 * 出典: Wikipedia「やはり俺の青春ラブコメはまちがっている。の登場人物」で確認できた項目と、
 * モデル知識による推定（notes に「推定」と記載）を含む。原作本文の引用は含めず、特徴の要約のみ。
 * 誤りがあれば設定画面で修正できる。
 */
export const OREGAIRU_SEED_ID = "oregairu";

const c = (character: Partial<Character> & { name: string }): Character => ({
  reading: "",
  aliases: [],
  firstPerson: "",
  speech: "",
  addressing: "",
  notes: "",
  ...character,
});

const characters: Character[] = [
  c({
    name: "比企谷八幡",
    reading: "ひきがや はちまん",
    aliases: ["比企谷", "八幡", "ヒッキー", "ヒキタニくん", "ヒキタニ君"],
    firstPerson: "俺",
    speech: "皮肉・自虐的。原作では地の文の語り手",
    addressing: "雪乃を「雪ノ下」、結衣を「由比ヶ浜」、沙希を「川なんとかさん」とうろ覚えで呼ぶ",
    notes: "総武高校2年F組、奉仕部。一人称・口調・雪乃/結衣の呼び方は推定",
  }),
  c({
    name: "雪ノ下雪乃",
    reading: "ゆきのした ゆきの",
    aliases: ["雪ノ下", "雪乃", "ゆきのん", "ユキペディア"],
    firstPerson: "私",
    speech: "丁寧だが毒舌。「〜かしら」「〜のよ」",
    addressing: "八幡を「比企谷くん」、結衣を「由比ヶ浜さん」、陽乃を「姉さん」",
    notes: "総武高校2年J組、奉仕部部長。一人称・口調・呼び方は推定",
  }),
  c({
    name: "由比ヶ浜結衣",
    reading: "ゆいがはま ゆい",
    aliases: ["由比ヶ浜", "結衣", "ガハマさん"],
    firstPerson: "あたし",
    speech: "挨拶は「やっはろー」。ギャル風の言葉遣い",
    addressing: "八幡を「ヒッキー」、雪乃を「ゆきのん」",
    notes: "総武高校2年F組、奉仕部。飼い犬はサブレ。一人称・呼び方・ガハマさんは推定",
  }),
  c({
    name: "比企谷小町",
    reading: "ひきがや こまち",
    aliases: ["小町"],
    firstPerson: "小町",
    speech: "「小町的にポイント高い」",
    addressing: "八幡を「お兄ちゃん」「ごみいちゃん」",
    notes: "八幡の妹、中学三年生・生徒会役員。小町ポイント以外は推定",
  }),
  c({
    name: "戸塚彩加",
    reading: "とつか さいか",
    aliases: ["戸塚", "彩加"],
    firstPerson: "僕",
    speech: "穏やか（男子）",
    addressing: "八幡を「八幡」（当初は「比企谷君」）",
    notes: "総武高校2年F組、テニス部。一人称・口調は推定",
  }),
  c({
    name: "材木座義輝",
    reading: "ざいもくざ よしてる",
    aliases: ["材木座", "剣豪将軍"],
    firstPerson: "我",
    speech: "中二病。時代がかった口調。自称「剣豪将軍」",
    addressing: "八幡を「相棒」「八幡」",
    notes: "総武高校2年C組。口調の詳細と「八幡」呼びは推定",
  }),
  c({
    name: "平塚静",
    reading: "ひらつか しずか",
    aliases: ["平塚先生"],
    firstPerson: "私",
    speech: "男勝り。少年漫画ネタ",
    addressing: "八幡を「比企谷」",
    notes: "国語教師・生活指導・奉仕部顧問。一人称・口調・呼び方は推定",
  }),
  c({
    name: "葉山隼人",
    reading: "はやま はやと",
    aliases: ["葉山", "隼人"],
    firstPerson: "俺",
    speech: "爽やか",
    addressing: "八幡を「ヒキタニ君」、後に「比企谷（君）」",
    notes: "総武高校2年F組、サッカー部。一人称・口調は推定",
  }),
  c({
    name: "三浦優美子",
    reading: "みうら ゆみこ",
    aliases: ["三浦", "優美子"],
    firstPerson: "あーし",
    speech: "傲岸不遜かつ苛烈",
    addressing: "葉山を「隼人」、結衣を「結衣」",
    notes: "総武高校2年F組。呼び方は推定",
  }),
  c({
    name: "海老名姫菜",
    reading: "えびな ひな",
    aliases: ["海老名", "姫菜"],
    firstPerson: "私",
    speech: "腐女子ネタ",
    addressing: "八幡を「ヒキタニ君」（二人の時は「比企谷君」）",
    notes: "総武高校2年F組。一人称・口調は推定",
  }),
  c({
    name: "戸部翔",
    reading: "とべ かける",
    aliases: ["戸部"],
    firstPerson: "俺",
    speech: "「〜っしょ」「っべー」等のチャラい口調",
    addressing: "八幡を「ヒキタニくん」",
    notes: "総武高校2年F組、サッカー部。一人称・口調・呼び方は推定",
  }),
  c({
    name: "川崎沙希",
    reading: "かわさき さき",
    aliases: ["川崎", "沙希", "川なんとかさん"],
    firstPerson: "あたし",
    speech: "無愛想で口が悪い。ブラコン",
    addressing: "八幡を「あんた」",
    notes: "総武高校2年F組。一人称は推定",
  }),
  c({
    name: "川崎大志",
    reading: "かわさき たいし",
    aliases: ["大志"],
    notes: "沙希の弟、中学三年生",
  }),
  c({
    name: "川崎京華",
    reading: "かわさき けいか",
    aliases: ["京華"],
    speech: "幼児",
    addressing: "八幡を「はーちゃん」",
    notes: "沙希の妹、保育園児",
  }),
  c({
    name: "一色いろは",
    reading: "いっしき いろは",
    aliases: ["一色", "いろは"],
    firstPerson: "わたし",
    speech: "あざとい後輩口調",
    addressing: "八幡を「先輩」、結衣を「結衣先輩」、雪乃を「雪ノ下先輩」",
    notes: "総武高校1年C組、サッカー部マネージャー、後に生徒会長。一人称・口調・呼び方は推定",
  }),
  c({
    name: "雪ノ下陽乃",
    reading: "ゆきのした はるの",
    aliases: ["陽乃", "はるさん"],
    firstPerson: "私",
    speech: "外面がよく底知れない",
    addressing: "雪乃を「雪乃ちゃん」、八幡を「比企谷くん」、めぐりを呼び捨て",
    notes: "雪乃の姉、大学生。めぐりの呼び捨て以外は推定",
  }),
  c({
    name: "城廻めぐり",
    reading: "しろめぐり めぐり",
    aliases: ["城廻", "めぐり", "めぐり先輩"],
    firstPerson: "私",
    speech: "おっとり",
    addressing: "陽乃を「はるさん」、八幡を「比企谷くん」",
    notes: "生徒会長（いろはの前任）。陽乃の呼び方以外は推定",
  }),
  c({
    name: "相模南",
    reading: "さがみ みなみ",
    aliases: ["相模"],
    speech: "八幡を見下している",
    notes: "総武高校2年F組、相模グループのリーダー格",
  }),
  c({
    name: "折本かおり",
    reading: "おりもと かおり",
    aliases: ["折本"],
    speech: "口癖は「それあるー！」。姉御肌を自称",
    addressing: "八幡を「比企谷」",
    notes: "海浜総合高校、八幡の中学時代の同級生。呼び方は推定",
  }),
  c({
    name: "玉縄",
    reading: "たまなわ",
    speech: "カタカナ語を多用する意識高い系",
    notes: "海浜総合高校の生徒会長",
  }),
  c({
    name: "鶴見留美",
    reading: "つるみ るみ",
    aliases: ["鶴見", "留美", "ルミルミ"],
    speech: "気が強い",
    addressing: "八幡を「八幡」",
    notes: "小学6年生。「ルミルミ」は推定",
  }),
  c({ name: "大和", reading: "やまと", notes: "総武高校2年F組、ラグビー部、葉山グループ" }),
  c({ name: "大岡", reading: "おおおか", notes: "総武高校2年F組、野球部、葉山グループ" }),
];

const glossary = [
  "奉仕部",
  "総武高校",
  "千葉市立総武高等学校",
  "海浜総合高校",
  "葉山グループ",
  "相模グループ",
  "東京ディスティニーランド",
  "ディスティニーランド",
  "パンさん: パンダのキャラクター",
  "ハロー、ミスターパンダ: パンさんの原題",
  "サブレ: 結衣の飼い犬",
  "カマクラ: 比企谷家の猫",
  "ユキペディア",
  "小町ポイント",
  "剣豪将軍",
  "やっはろー",
  "MAXコーヒー: 八幡の好物（推定）",
  "千葉村: 林間学校の行き先（推定）",
].join("\n");

export function oregairuSeed(): WorkProfile {
  return {
    id: OREGAIRU_SEED_ID,
    title: "やはり俺の青春ラブコメはまちがっている。",
    seedId: OREGAIRU_SEED_ID,
    notes: [
      "原作は渡航『やはり俺の青春ラブコメはまちがっている。』（略称: 俺ガイル）。舞台は千葉。",
      "原作は比企谷八幡の一人称視点で、皮肉・自虐・パロディ・メタ発言を多用する独特の地の文（推定）。それ自体を誤りとしない。",
    ].join("\n"),
    characters: structuredClone(characters),
    glossary,
  };
}

export const SEED_WORKS: Record<string, () => WorkProfile> = {
  [OREGAIRU_SEED_ID]: oregairuSeed,
};
