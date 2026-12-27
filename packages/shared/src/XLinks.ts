// The links X finds in a post's text, as its open text library finds them
// (twitter-text 3.1, Apache-2.0, `extractUrlsWithIndices`): with or without
// a scheme, on a domain whose top-level domain X knows, so `peal.social`
// is a link and `localhost` is not. X counts each one as 23 characters.

// The top-level domains X knows, generic then country codes, longest
// first where one begins another, as twitter-text lists them.
const genericDomains = [
  "삼성|닷컴|닷넷|香格里拉|餐厅|食品|飞利浦|電訊盈科|集团|通販|购物|谷歌|诺基亚|联通|网络|网站|网店|网址|组织机构|",
  "移动|珠宝|点看|游戏|淡马锡|机构|書籍|时尚|新闻|政府|政务|招聘|手表|手机|我爱你|慈善|微博|广东|工行|家電|娱乐|",
  "天主教|大拿|大众汽车|在线|嘉里大酒店|嘉里|商标|商店|商城|公益|公司|八卦|健康|信息|佛山|企业|中文网|中信|世界|",
  "ポイント|ファッション|セール|ストア|コム|グーグル|クラウド|みんな|คอม|संगठन|नेट|कॉम|همراه|موقع|",
  "موبايلي|كوم|كاثوليك|عرب|شبكة|بيتك|بازار|العليان|ارامكو|اتصالات|",
  "ابوظبي|קום|сайт|рус|орг|онлайн|москва|ком|католик|дети|zuerich|",
  "zone|zippo|zip|zero|zara|zappos|yun|youtube|you|yokohama|yoga|",
  "yodobashi|yandex|yamaxun|yahoo|yachts|xyz|xxx|xperia|xin|xihuan|",
  "xfinity|xerox|xbox|wtf|wtc|wow|world|works|work|woodside|",
  "wolterskluwer|wme|winners|wine|windows|win|williamhill|wiki|wien|",
  "whoswho|weir|weibo|wedding|wed|website|weber|webcam|",
  "weatherchannel|weather|watches|watch|warman|wanggou|wang|walter|",
  "walmart|wales|vuelos|voyage|voto|voting|vote|volvo|volkswagen|",
  "vodka|vlaanderen|vivo|viva|vistaprint|vista|vision|visa|virgin|",
  "vip|vin|villas|viking|vig|video|viajes|vet|versicherung|",
  "vermögensberatung|vermögensberater|verisign|ventures|vegas|",
  "vanguard|vana|vacations|ups|uol|uno|university|unicom|uconnect|",
  "ubs|ubank|tvs|tushu|tunes|tui|tube|trv|trust|travelersinsurance|",
  "travelers|travelchannel|travel|training|trading|trade|toys|toyota|",
  "town|tours|total|toshiba|toray|top|tools|tokyo|today|tmall|tkmaxx|",
  "tjx|tjmaxx|tirol|tires|tips|tiffany|tienda|tickets|tiaa|theatre|",
  "theater|thd|teva|tennis|temasek|telefonica|telecity|tel|",
  "technology|tech|team|tdk|tci|taxi|tax|tattoo|tatar|tatamotors|",
  "target|taobao|talk|taipei|tab|systems|symantec|sydney|swiss|",
  "swiftcover|swatch|suzuki|surgery|surf|support|supply|supplies|",
  "sucks|style|study|studio|stream|store|storage|stockholm|stcgroup|",
  "stc|statoil|statefarm|statebank|starhub|star|staples|stada|srt|",
  "srl|spreadbetting|spot|sport|spiegel|space|soy|sony|song|",
  "solutions|solar|sohu|software|softbank|social|soccer|sncf|smile|",
  "smart|sling|skype|sky|skin|ski|site|singles|sina|silk|shriram|",
  "showtime|show|shouji|shopping|shop|shoes|shiksha|shia|shell|shaw|",
  "sharp|shangrila|sfr|sexy|sex|sew|seven|ses|services|sener|select|",
  "seek|security|secure|seat|search|scot|scor|scjohnson|science|",
  "schwarz|schule|school|scholarships|schmidt|schaeffler|scb|sca|sbs|",
  "sbi|saxo|save|sas|sarl|sapo|sap|sanofi|sandvikcoromant|sandvik|",
  "samsung|samsclub|salon|sale|sakura|safety|safe|saarland|ryukyu|",
  "rwe|run|ruhr|rugby|rsvp|room|rogers|rodeo|rocks|rocher|rmit|rip|",
  "rio|ril|rightathome|ricoh|richardli|rich|rexroth|reviews|review|",
  "restaurant|rest|republican|report|repair|rentals|rent|ren|",
  "reliance|reit|reisen|reise|rehab|redumbrella|redstone|red|recipes|",
  "realty|realtor|realestate|read|raid|radio|racing|qvc|quest|quebec|",
  "qpon|pwc|pub|prudential|pru|protection|property|properties|promo|",
  "progressive|prof|productions|prod|pro|prime|press|praxi|pramerica|",
  "post|porn|politie|poker|pohl|pnc|plus|plumbing|playstation|play|",
  "place|pizza|pioneer|pink|ping|pin|pid|pictures|pictet|pics|piaget|",
  "physio|photos|photography|photo|phone|philips|phd|pharmacy|pfizer|",
  "pet|pccw|pay|passagens|party|parts|partners|pars|paris|panerai|",
  "panasonic|pamperedchef|page|ovh|ott|otsuka|osaka|origins|",
  "orientexpress|organic|org|orange|oracle|open|ooo|onyourside|",
  "online|onl|ong|one|omega|ollo|oldnavy|olayangroup|olayan|okinawa|",
  "office|off|observer|obi|nyc|ntt|nrw|nra|nowtv|nowruz|now|norton|",
  "northwesternmutual|nokia|nissay|nissan|ninja|nikon|nike|nico|nhk|",
  "ngo|nfl|nexus|nextdirect|next|news|newholland|new|neustar|network|",
  "netflix|netbank|net|nec|nba|navy|natura|nationwide|name|nagoya|",
  "nadex|nab|mutuelle|mutual|museum|mtr|mtpc|mtn|msd|movistar|movie|",
  "mov|motorcycles|moto|moscow|mortgage|mormon|mopar|montblanc|",
  "monster|money|monash|mom|moi|moe|moda|mobily|mobile|mobi|mma|mls|",
  "mlb|mitsubishi|mit|mint|mini|mil|microsoft|miami|metlife|merckmsd|",
  "meo|menu|men|memorial|meme|melbourne|meet|media|med|mckinsey|",
  "mcdonalds|mcd|mba|mattel|maserati|marshalls|marriott|markets|",
  "marketing|market|map|mango|management|man|makeup|maison|maif|",
  "madrid|macys|luxury|luxe|lupin|lundbeck|ltda|ltd|lplfinancial|lpl|",
  "love|lotto|lotte|london|lol|loft|locus|locker|loans|loan|llp|llc|",
  "lixil|living|live|lipsy|link|linde|lincoln|limo|limited|lilly|",
  "like|lighting|lifestyle|lifeinsurance|life|lidl|liaison|lgbt|",
  "lexus|lego|legal|lefrak|leclerc|lease|lds|lawyer|law|latrobe|",
  "latino|lat|lasalle|lanxess|landrover|land|lancome|lancia|",
  "lancaster|lamer|lamborghini|ladbrokes|lacaixa|kyoto|kuokgroup|",
  "kred|krd|kpn|kpmg|kosher|komatsu|koeln|kiwi|kitchen|kindle|kinder|",
  "kim|kia|kfh|kerryproperties|kerrylogistics|kerryhotels|kddi|",
  "kaufen|juniper|juegos|jprs|jpmorgan|joy|jot|joburg|jobs|jnj|jmp|",
  "jll|jlc|jio|jewelry|jetzt|jeep|jcp|jcb|java|jaguar|iwc|iveco|itv|",
  "itau|istanbul|ist|ismaili|iselect|irish|ipiranga|investments|",
  "intuit|international|intel|int|insure|insurance|institute|ink|ing|",
  "info|infiniti|industries|inc|immobilien|immo|imdb|imamat|ikano|",
  "iinet|ifm|ieee|icu|ice|icbc|ibm|hyundai|hyatt|hughes|htc|hsbc|how|",
  "house|hotmail|hotels|hoteles|hot|hosting|host|hospital|horse|",
  "honeywell|honda|homesense|homes|homegoods|homedepot|holiday|",
  "holdings|hockey|hkt|hiv|hitachi|hisamitsu|hiphop|hgtv|hermes|here|",
  "helsinki|help|healthcare|health|hdfcbank|hdfc|hbo|haus|hangout|",
  "hamburg|hair|guru|guitars|guide|guge|gucci|guardian|group|grocery|",
  "gripe|green|gratis|graphics|grainger|gov|got|gop|google|goog|",
  "goodyear|goodhands|goo|golf|goldpoint|gold|godaddy|gmx|gmo|gmbh|",
  "gmail|globo|global|gle|glass|glade|giving|gives|gifts|gift|ggee|",
  "george|genting|gent|gea|gdn|gbiz|gay|garden|gap|games|game|gallup|",
  "gallo|gallery|gal|fyi|futbol|furniture|fund|fun|fujixerox|fujitsu|",
  "ftr|frontier|frontdoor|frogans|frl|fresenius|free|fox|foundation|",
  "forum|forsale|forex|ford|football|foodnetwork|food|foo|fly|",
  "flsmidth|flowers|florist|flir|flights|flickr|fitness|fit|fishing|",
  "fish|firmdale|firestone|fire|financial|finance|final|film|fido|",
  "fidelity|fiat|ferrero|ferrari|feedback|fedex|fast|fashion|farmers|",
  "farm|fans|fan|family|faith|fairwinds|fail|fage|extraspace|express|",
  "exposed|expert|exchange|everbank|events|eus|eurovision|etisalat|",
  "esurance|estate|esq|erni|ericsson|equipment|epson|epost|",
  "enterprises|engineering|engineer|energy|emerck|email|education|",
  "edu|edeka|eco|eat|earth|dvr|dvag|durban|dupont|duns|dunlop|duck|",
  "dubai|dtv|drive|download|dot|doosan|domains|doha|dog|dodge|doctor|",
  "docs|dnp|diy|dish|discover|discount|directory|direct|digital|diet|",
  "diamonds|dhl|dev|design|desi|dentist|dental|democrat|delta|",
  "deloitte|dell|delivery|degree|deals|dealer|deal|dds|dclk|day|",
  "datsun|dating|date|data|dance|dad|dabur|cyou|cymru|cuisinella|csc|",
  "cruises|cruise|crs|crown|cricket|creditunion|creditcard|credit|",
  "cpa|courses|coupons|coupon|country|corsica|coop|cool|",
  "cookingchannel|cooking|contractors|contact|consulting|",
  "construction|condos|comsec|computer|compare|company|community|",
  "commbank|comcast|com|cologne|college|coffee|codes|coach|clubmed|",
  "club|cloud|clothing|clinique|clinic|click|cleaning|claims|",
  "cityeats|city|citic|citi|citadel|cisco|circle|cipriani|church|",
  "chrysler|chrome|christmas|chloe|chintai|cheap|chat|chase|charity|",
  "channel|chanel|cfd|cfa|cern|ceo|center|ceb|cbs|cbre|cbn|cba|",
  "catholic|catering|cat|casino|cash|caseih|case|casa|cartier|cars|",
  "careers|career|care|cards|caravan|car|capitalone|capital|capetown|",
  "canon|cancerresearch|camp|camera|cam|calvinklein|call|cal|cafe|",
  "cab|bzh|buzz|buy|business|builders|build|bugatti|budapest|",
  "brussels|brother|broker|broadway|bridgestone|bradesco|box|",
  "boutique|bot|boston|bostik|bosch|boots|booking|book|boo|bond|bom|",
  "bofa|boehringer|boats|bnpparibas|bnl|bmw|bms|blue|bloomberg|blog|",
  "blockbuster|blanco|blackfriday|black|biz|bio|bingo|bing|bike|bid|",
  "bible|bharti|bet|bestbuy|best|berlin|bentley|beer|beauty|beats|",
  "bcn|bcg|bbva|bbt|bbc|bayern|bauhaus|basketball|baseball|bargains|",
  "barefoot|barclays|barclaycard|barcelona|bar|bank|band|",
  "bananarepublic|banamex|baidu|baby|azure|axa|aws|avianca|autos|",
  "auto|author|auspost|audio|audible|audi|auction|attorney|athleta|",
  "associates|asia|asda|arte|art|arpa|army|archi|aramco|arab|",
  "aquarelle|apple|app|apartments|aol|anz|anquan|android|analytics|",
  "amsterdam|amica|amfam|amex|americanfamily|americanexpress|alstom|",
  "alsace|ally|allstate|allfinanz|alipay|alibaba|alfaromeo|akdn|",
  "airtel|airforce|airbus|aigo|aig|agency|agakhan|africa|afl|",
  "afamilycompany|aetna|aero|aeg|adult|ads|adac|actor|active|aco|",
  "accountants|accountant|accenture|academy|abudhabi|abogado|able|",
  "abc|abbvie|abbott|abb|abarth|aarp|aaa|onion",
].join("");

const countryDomains = [
  "한국|香港|澳門|新加坡|台灣|台湾|中國|中国|გე|ລາວ|ไทย|ලංකා|ഭാരതം|ಭಾರತ|భారత్|",
  "சிங்கப்பூர்|இலங்கை|இந்தியா|ଭାରତ|ભારત|ਭਾਰਤ|ভাৰত|ভারত|বাংলা|भारोत|",
  "भारतम्|भारत|ڀارت|پاکستان|موريتانيا|مليسيا|مصر|قطر|فلسطين|عمان|",
  "عراق|سورية|سودان|تونس|بھارت|بارت|ایران|امارات|المغرب|السعودية|",
  "الجزائر|البحرين|الاردن|հայ|қаз|укр|срб|рф|мон|мкд|ею|бел|бг|ευ|ελ|",
  "zw|zm|za|yt|ye|ws|wf|vu|vn|vi|vg|ve|vc|va|uz|uy|us|um|uk|ug|ua|tz|",
  "tw|tv|tt|tr|tp|to|tn|tm|tl|tk|tj|th|tg|tf|td|tc|sz|sy|sx|sv|su|st|",
  "ss|sr|so|sn|sm|sl|sk|sj|si|sh|sg|se|sd|sc|sb|sa|rw|ru|rs|ro|re|qa|",
  "py|pw|pt|ps|pr|pn|pm|pl|pk|ph|pg|pf|pe|pa|om|nz|nu|nr|np|no|nl|ni|",
  "ng|nf|ne|nc|na|mz|my|mx|mw|mv|mu|mt|ms|mr|mq|mp|mo|mn|mm|ml|mk|mh|",
  "mg|mf|me|md|mc|ma|ly|lv|lu|lt|ls|lr|lk|li|lc|lb|la|kz|ky|kw|kr|kp|",
  "kn|km|ki|kh|kg|ke|jp|jo|jm|je|it|is|ir|iq|io|in|im|il|ie|id|hu|ht|",
  "hr|hn|hm|hk|gy|gw|gu|gt|gs|gr|gq|gp|gn|gm|gl|gi|gh|gg|gf|ge|gd|gb|",
  "ga|fr|fo|fm|fk|fj|fi|eu|et|es|er|eh|eg|ee|ec|dz|do|dm|dk|dj|de|cz|",
  "cy|cx|cw|cv|cu|cr|co|cn|cm|cl|ck|ci|ch|cg|cf|cd|cc|ca|bz|by|bw|bv|",
  "bt|bs|br|bq|bo|bn|bm|bl|bj|bi|bh|bg|bf|be|bd|bb|ba|az|ax|aw|au|at|",
  "as|ar|aq|ao|an|am|al|ai|ag|af|ae|ad|ac",
].join("");

// Builds a pattern's source from the parts it names as `#{name}`.
const supplant = (source: string, parts: Readonly<Record<string, string>>): string =>
  source.replaceAll(/#\{(?<name>\w+)\}/gu, (_, name: string) => parts[name] ?? "");

const pureAsciiTld = /^[a-z]+$/u;
const asciiTldSet = new Set<string>();
const nonAsciiTlds: string[] = [];

for (const list of [genericDomains, countryDomains]) {
  for (const tld of list.split("|")) {
    if (pureAsciiTld.test(tld)) {
      asciiTldSet.add(tld);
    } else if (tld.length > 0) {
      nonAsciiTlds.push(tld);
    }
  }
}

const nonAsciiTldPattern = new RegExp(
  `(?:${nonAsciiTlds.join("|")})(?=[^0-9a-zA-Z@+\\-]|$)`,
  "yiu",
);

const invalidCharacters = String.raw`￾﻿￿`;

const directionalMarkers = String.raw`‪-‮؜‎‏⁦-⁩`;

const spaces = String.raw`\x09-\x0D\x20\x85\xA0 ᠎ -     　`;

const punctuation = String.raw`!'#%&\(\)*+,\\\-.\/:;<=>?@\[\]\^_\{\|\}~$`;

const latinAccents = String.raw`\xC0-\xD6\xD8-\xF6\xF8-\xFFĀ-ɏɓɔɖɗəɛɣɨɯɲʉʋʻ̀-ͯḀ-ỿ`;

const cyrillic = String.raw`Ѐ-ӿ`;

const parts = {
  cyrillic,
  directionalMarkers,
  invalidCharacters,
  latinAccents,
  punctuation,
  spaces,
};

const domainCharacter = supplant(
  "[^#{punctuation}#{spaces}#{invalidCharacters}#{directionalMarkers}]",
  parts,
);

const labelPart = supplant("#{c}+(?:[_\\-]+#{c}+)*", { c: domainCharacter });

const pathCharacter = supplant(
  "[a-z#{cyrillic}0-9!*';:=+,.$\\/%#\\[\\]\\-\\u2013_~@|&#{latinAccents}]",
  parts,
);

const balancedParentheses = supplant("\\((?:#{p}+|(?:#{p}*\\(#{p}+\\)#{p}*))\\)", {
  p: pathCharacter,
});

// Left ungrouped, as twitter-text has it: inside the path, its `|` splits
// the path's first form in two.
const pathEnding = supplant("[+\\-a-z#{cyrillic}0-9=_#\\/#{latinAccents}]|(?:#{parens})", {
  ...parts,
  parens: balancedParentheses,
});

const path = supplant("(?:(?:#{p}*(?:#{parens}#{p}*)*#{end})|(?:@#{p}+\\/))", {
  end: pathEnding,
  p: pathCharacter,
  parens: balancedParentheses,
});

const queryCharacter = "[a-z0-9!?*'@\\(\\);:&=+$\\/%#\\[\\]\\-_.,~|]";

const queryEnding = "[a-z0-9\\-_&=#\\/]";

// The character a link may follow; it may also begin the text.
const precedingCharacter = new RegExp(
  supplant("^(?:[^A-Za-z0-9@＠$#＃#{invalidCharacters}]|[#{directionalMarkers}])$", parts),
  "u",
);

// A whole run of label characters. Each run is read once, so finding hosts takes time
// proportional to the text, however it is written.
const labelRunPattern = new RegExp(`(?:${domainCharacter}|[_\\-])+`, "gu");
const labelCharacterPattern = new RegExp(domainCharacter, "yu");

const urlTailPattern = new RegExp(
  supplant("(?::[0-9]+)?(?<path>\\/#{path}*)?(?:\\?#{query}*#{queryEnding})?", {
    path,
    query: queryCharacter,
    queryEnding,
  }),
  "yiu",
);

const asciiLabelChars = supplant("[\\-a-z0-9#{latinAccents}]", parts);
const asciiDomainCandidatePattern = new RegExp(`(?:${asciiLabelChars}+\\.)+${labelPart}`, "giu");
const pureAsciiDomainChars = /^[a-z0-9.-]+$/iu;

const isTldBoundaryCode = (code: number): boolean =>
  !(
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 64 ||
    code === 43 ||
    code === 45
  );

// Returns the UTF-16 length of a valid TLD starting at `tldStart` in `input`, or 0.
const matchTldLengthAt = (input: string, tldStart: number): number => {
  if (tldStart >= input.length) {
    return 0;
  }

  const first = input.charCodeAt(tldStart);

  if ((first >= 65 && first <= 90) || (first >= 97 && first <= 122)) {
    // Punycode TLD: `xn--[-0-9a-z]+` (case-insensitive)
    if (
      (first === 120 || first === 88) &&
      tldStart + 4 < input.length &&
      (input.charCodeAt(tldStart + 1) === 110 || input.charCodeAt(tldStart + 1) === 78) &&
      input.charCodeAt(tldStart + 2) === 45 &&
      input.charCodeAt(tldStart + 3) === 45
    ) {
      let end = tldStart + 4;

      while (end < input.length) {
        const code = input.charCodeAt(end);

        if (
          (code >= 48 && code <= 57) ||
          (code >= 65 && code <= 90) ||
          (code >= 97 && code <= 122) ||
          code === 45
        ) {
          end += 1;
        } else {
          break;
        }
      }

      if (end > tldStart + 4) {
        return end - tldStart;
      }
    }

    let end = tldStart + 1;

    while (end < input.length) {
      const code = input.charCodeAt(end);

      if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
        end += 1;
      } else {
        break;
      }
    }

    // Handle the two mixed ASCII+umlaut gTLDs (`vermögensberatung`, `vermögensberater`).
    if (
      end - tldStart === 4 &&
      (first === 118 || first === 86) &&
      end < input.length &&
      (input.charCodeAt(end) === 0xf6 || input.charCodeAt(end) === 0xd6)
    ) {
      nonAsciiTldPattern.lastIndex = tldStart;
      const mixedMatch = nonAsciiTldPattern.exec(input);

      if (mixedMatch !== null) {
        return mixedMatch[0].length;
      }
    }

    const nextCode = end < input.length ? input.charCodeAt(end) : -1;

    if (isTldBoundaryCode(nextCode)) {
      const candidate = input.slice(tldStart, end).toLowerCase();

      if (asciiTldSet.has(candidate)) {
        return end - tldStart;
      }
    }

    return 0;
  }

  if (first >= 0x80) {
    nonAsciiTldPattern.lastIndex = tldStart;
    const match = nonAsciiTldPattern.exec(input);

    return match !== null ? match[0].length : 0;
  }

  return 0;
};

// Where the domain that has its last dot at `dot` ends, or -1: the label before the dot,
// from `labelStart`, may not contain `_`, and a top-level domain X knows must follow.
const domainEndAt = (
  input: string,
  {
    allowUnderscoreInPenultimate,
    dot,
    labelStart,
  }: {
    readonly allowUnderscoreInPenultimate: boolean;
    readonly dot: number;
    readonly labelStart: number;
  },
): number => {
  if (!allowUnderscoreInPenultimate) {
    for (let index = labelStart; index < dot; index += 1) {
      if (input.charCodeAt(index) === 95) {
        return -1;
      }
    }
  }

  const tldLength = matchTldLengthAt(input, dot + 1);

  return tldLength > 0 ? dot + 1 + tldLength : -1;
};

// Finds the longest valid domain end offset inside `input[candidateStart..candidateEnd]`.
const findLongestValidDomainEnd = (
  input: string,
  {
    allowUnderscoreInPenultimate,
    candidateEnd,
    candidateStart,
  }: {
    readonly allowUnderscoreInPenultimate: boolean;
    readonly candidateEnd: number;
    readonly candidateStart: number;
  },
): number => {
  let labelStart = candidateStart;
  let longest = -1;

  for (let index = candidateStart; index < candidateEnd; index += 1) {
    if (input.charCodeAt(index) === 46) {
      longest = Math.max(
        longest,
        domainEndAt(input, { allowUnderscoreInPenultimate, dot: index, labelStart }),
      );
      labelStart = index + 1;
    }
  }

  return longest;
};

const hasValidAsciiDomain = (input: string): boolean => {
  asciiDomainCandidatePattern.lastIndex = 0;

  while (true) {
    const match = asciiDomainCandidatePattern.exec(input);

    if (match === null) {
      return false;
    }

    const candidateStart = match.index;
    const candidateEnd = candidateStart + match[0].length;

    if (
      findLongestValidDomainEnd(input, {
        allowUnderscoreInPenultimate: true,
        candidateEnd,
        candidateStart,
      }) !== -1
    ) {
      return true;
    }
  }
};

const shortLink = new RegExp(
  supplant("^https?:\\/\\/t\\.co\\/(?<slug>[a-z0-9]+)(?:\\?#{query}*#{queryEnding})?", {
    query: queryCharacter,
    queryEnding,
  }),
  "iu",
);

// A link without a scheme cannot follow these.
const invalidBeforeBareLink = /[-_./]$/u;

const maxLinkLength = 4096;

const maxShortLinkSlug = 40;

const maxLabelLength = 63;

const defaultScheme = "https://";

// Punycode (RFC 3492), as IDNA encodes a label that is not ASCII.
const base = 36;
const tMin = 1;
const tMax = 26;
const skew = 38;
const damp = 700;
const initialBias = 72;
const initialN = 128;

const adapt = ({
  delta,
  first,
  points,
}: {
  readonly delta: number;
  readonly first: boolean;
  readonly points: number;
}): number => {
  let scaled = Math.floor(first ? delta / damp : delta / 2);
  scaled += Math.floor(scaled / points);
  let offset = 0;

  while (scaled > Math.floor(((base - tMin) * tMax) / 2)) {
    scaled = Math.floor(scaled / (base - tMin));
    offset += base;
  }

  return Math.floor(offset + ((base - tMin + 1) * scaled) / (scaled + skew));
};

const digitOf = (digit: number): string =>
  String.fromCodePoint(digit < 26 ? digit + 97 : digit + 22);

const threshold = (position: number, bias: number): number => {
  if (position <= bias) {
    return tMin;
  }

  return position >= bias + tMax ? tMax : position - bias;
};

// A delta as punycode's variable-length digits.
const deltaDigits = (delta: number, bias: number): string => {
  let digits = "";
  let remaining = delta;
  let position = base;
  let digitThreshold = threshold(position, bias);

  while (remaining >= digitThreshold) {
    digits += digitOf(digitThreshold + ((remaining - digitThreshold) % (base - digitThreshold)));
    remaining = Math.floor((remaining - digitThreshold) / (base - digitThreshold));
    position += base;
    digitThreshold = threshold(position, bias);
  }

  return digits + digitOf(remaining);
};

const punycodeOf = (label: string): string => {
  const points = Array.from(label, (character) => character.codePointAt(0) ?? 0);

  const basic = points.filter((point) => point < initialN);

  let output = String.fromCodePoint(...basic);
  let handled = basic.length;

  if (handled > 0) {
    output += "-";
  }

  let currentPoint = initialN;
  let delta = 0;
  let bias = initialBias;

  while (handled < points.length) {
    let next = Number.POSITIVE_INFINITY;

    for (const point of points) {
      if (point >= currentPoint && point < next) {
        next = point;
      }
    }

    delta += (next - currentPoint) * (handled + 1);
    currentPoint = next;

    for (const point of points) {
      if (point < currentPoint) {
        delta += 1;
      } else if (point === currentPoint) {
        output += deltaDigits(delta, bias);
        bias = adapt({ delta, first: handled === basic.length, points: handled + 1 });
        delta = 0;
        handled += 1;
      }
    }

    delta += 1;
    currentPoint += 1;
  }

  return output;
};

const nonAscii = /[^\u0020-\u007E]/u;

const labelSeparators = /[。．｡]/u;

// A label as IDNA writes it in ASCII, as twitter-text's punycode does: the
// ideographic full stops it also takes for dots split it further.
const asciiLabel = (label: string): string =>
  label
    .split(labelSeparators)
    .map((part) => (nonAscii.test(part) ? `xn--${punycodeOf(part)}` : part))
    .join(".");

// Whether a domain can be written in ASCII, each label 1 to 63 long. The
// patterns read `folded`; the labels are encoded as written.
const isValidDomain = (folded: string, host: string): boolean => {
  let labelStart = 0;

  for (let index = 0; index <= host.length; index += 1) {
    if (index === host.length || host.charCodeAt(index) === 46) {
      // Punycode writes at least one character for each one in the label, which takes at
      // most two UTF-16 units, so a longer label needs no encoding to be refused.
      if (index - labelStart > maxLabelLength * 2) {
        return false;
      }

      const label = host.slice(labelStart, index);
      const length = nonAscii.test(label) ? asciiLabel(label).length : label.length;

      if (length < 1 || length > maxLabelLength) {
        return false;
      }

      labelStart = index + 1;
    }
  }

  return !folded.startsWith("xn--") || hasValidAsciiDomain(folded);
};

// Unicode-aware patterns ignore case by Unicode's folding, which maps the
// long s and the Kelvin sign onto ASCII letters; twitter-text's patterns
// do not. Each is read as another letter that, like it, folds onto none,
// one UTF-16 unit for one, so offsets stay the same.
const asciiFolding = /[ſK]/gu;

const unfolded = (character: string) => (character === "ſ" ? "ƀ" : "℩");

/** A link X finds, by its UTF-16 offsets in the text. */
export interface XLink {
  readonly end: number;
  readonly start: number;
  readonly url: string;
}

// Where a link the pattern matched lies in the text.
interface Matched {
  readonly end: number;
  readonly hasPath: boolean;
  readonly host: string;
  // Where its domain ends.
  readonly hostEnd: number;
  readonly start: number;
}

// The ASCII domains a link without a scheme holds, each one a link, the
// last one running to the end of the link when it has a path.
const bareLinks = (
  text: string,
  { end, hasPath, host, hostEnd, start }: Matched,
): readonly XLink[] => {
  // Fast path: 99%+ of bare links have a pure ASCII `[a-z0-9.-]+` host, which is
  // already a single valid ASCII domain match (already TLD-validated).
  if (pureAsciiDomainChars.test(host)) {
    const linkEnd = hasPath ? end : hostEnd;

    return [
      {
        end: linkEnd,
        start,
        url: text.slice(start, linkEnd),
      },
    ];
  }

  const found: XLink[] = [];
  asciiDomainCandidatePattern.lastIndex = 0;

  while (true) {
    const match = asciiDomainCandidatePattern.exec(host);

    if (match === null) {
      break;
    }

    const candidateStart = match.index;
    const candidateEnd = candidateStart + match[0].length;
    const validEnd = findLongestValidDomainEnd(host, {
      allowUnderscoreInPenultimate: true,
      candidateEnd,
      candidateStart,
    });

    if (validEnd !== -1) {
      found.push({
        end: start + validEnd,
        start: start + candidateStart,
        url: text.slice(start + candidateStart, start + validEnd),
      });
      asciiDomainCandidatePattern.lastIndex = validEnd;
    }
  }

  const last = found.at(-1);

  if (last === undefined || !hasPath) {
    return found;
  }

  found[found.length - 1] = {
    end,
    start: last.start,
    url: last.url + text.slice(hostEnd, end),
  };

  return found;
};

// A link with a scheme, a `t.co` one cut after its slug, which may be no
// longer than 40.
const schemedLink = (
  text: string,
  { start, url }: { readonly start: number; readonly url: string },
): readonly XLink[] => {
  const short = shortLink.exec(url);

  if (short === null) {
    return [
      {
        end: start + url.length,
        start,
        url: text.slice(start, start + url.length),
      },
    ];
  }

  const { slug = "" } = short.groups ?? {};
  const end = start + short[0].length;

  return slug.length <= maxShortLinkSlug ? [{ end, start, url: text.slice(start, end) }] : [];
};

const emitLinksOf = (
  text: string,
  {
    before,
    end,
    folded,
    hasPath,
    hostEnd,
    hostStart,
    out,
    scheme,
    start,
  }: {
    readonly before: string;
    readonly end: number;
    readonly folded: string;
    readonly hasPath: boolean;
    readonly hostEnd: number;
    readonly hostStart: number;
    readonly out: XLink[];
    readonly scheme: string;
    readonly start: number;
  },
): void => {
  const bare = scheme === "";
  // twitter-text reads UTF-16 units: after a character outside the Basic
  // Multilingual Plane, its domain without a scheme starts with that
  // character's second half.
  const halfBefore = bare && before.length === 2 ? 1 : 0;
  const checkedFrom = hostStart - halfBefore;
  const urlLen = end - start;

  const valid =
    (bare ? defaultScheme : scheme).length + urlLen + halfBefore <= maxLinkLength &&
    isValidDomain(folded.slice(checkedFrom, hostEnd), text.slice(checkedFrom, hostEnd));

  if (!valid) {
    return;
  }

  if (!bare) {
    for (const link of schemedLink(text, { start, url: folded.slice(start, end) })) {
      out.push(link);
    }

    return;
  }

  if (invalidBeforeBareLink.test(before)) {
    return;
  }

  for (const link of bareLinks(text, {
    end,
    hasPath,
    host: folded.slice(hostStart, hostEnd),
    hostEnd,
    start,
  })) {
    out.push(link);
  }
};

// A dotted chain of labels that may hold a domain, and where the text before it begins.
interface HostCandidate {
  readonly before: string;
  // Where its first dot lies.
  readonly firstDot: number;
  readonly scheme: string;
  readonly start: number;
}

const isLabelJoiner = (code: number): boolean => code === 45 || code === 95;

const isLabelCharacterAt = (folded: string, index: number): boolean => {
  labelCharacterPattern.lastIndex = index;

  return labelCharacterPattern.test(folded);
};

// The character that ends at `index`, whole when it takes two UTF-16 units.
const characterBefore = (folded: string, index: number): string => {
  const pair = index >= 2 ? (folded.codePointAt(index - 2) ?? 0) : 0;

  return folded.slice(pair > 0xffff ? index - 2 : index - 1, index);
};

// The `http://` or `https://` that ends at `index`, when a link may begin with it.
const schemeBefore = (
  folded: string,
  { from, index }: { readonly from: number; readonly index: number },
): HostCandidate | undefined => {
  const tail = folded.slice(Math.max(0, index - defaultScheme.length), index);
  const scheme = /https?:\/\/$/iu.exec(tail)?.[0];

  if (scheme === undefined) {
    return undefined;
  }

  const start = index - scheme.length;
  const before = start === 0 ? "" : characterBefore(folded, start);

  return start - before.length >= from && (before === "" || precedingCharacter.test(before))
    ? { before, firstDot: index, scheme, start }
    : undefined;
};

// The first place in the run of label characters `folded[runStart..runEnd]`, which a dot
// follows, where a link without a scheme may begin.
const bareStartIn = (
  folded: string,
  {
    from,
    runEnd,
    runStart,
  }: { readonly from: number; readonly runEnd: number; readonly runStart: number },
): HostCandidate | undefined => {
  let before = runStart === 0 ? "" : characterBefore(folded, runStart);
  let start = runStart;

  while (start < runEnd) {
    const character = String.fromCodePoint(folded.codePointAt(start) ?? 0);
    const next = start + character.length;

    // At the start of the text, the pattern X uses first tries the first character as the
    // one before the link.
    const skipsFirst =
      start === 0 &&
      next < runEnd &&
      precedingCharacter.test(character) &&
      !isLabelJoiner(folded.charCodeAt(next));

    if (
      !skipsFirst &&
      !isLabelJoiner(folded.charCodeAt(start)) &&
      start - before.length >= from &&
      (start === 0 || precedingCharacter.test(before))
    ) {
      return { before, firstDot: runEnd, scheme: "", start };
    }

    before = character;
    start = next;
  }

  return undefined;
};

// The next dotted chain of labels at or after `from`.
const nextHostCandidate = (folded: string, from: number): HostCandidate | undefined => {
  let position = from;

  while (true) {
    labelRunPattern.lastIndex = position;
    const run = labelRunPattern.exec(folded);

    if (run === null) {
      return undefined;
    }

    const runStart = run.index;
    const runEnd = runStart + run[0].length;
    position = runEnd;

    if (
      folded.charCodeAt(runEnd) !== 46 ||
      isLabelJoiner(folded.charCodeAt(runEnd - 1)) ||
      !isLabelCharacterAt(folded, runEnd + 1)
    ) {
      continue;
    }

    const schemed = isLabelJoiner(folded.charCodeAt(runStart))
      ? undefined
      : schemeBefore(folded, { from, index: runStart });
    const found =
      schemed === undefined
        ? bareStartIn(folded, { from, runEnd, runStart })
        : { ...schemed, firstDot: runEnd };

    if (found !== undefined) {
      return found;
    }
  }
};

// Where the chain of labels that has a dot at `firstDot` ends.
const chainEndAfter = (folded: string, firstDot: number): number => {
  let dot = firstDot;

  while (true) {
    labelRunPattern.lastIndex = dot + 1;
    const run = labelRunPattern.exec(folded);
    let end = dot + 1 + (run?.[0].length ?? 0);

    if (
      folded.charCodeAt(end) === 46 &&
      !isLabelJoiner(folded.charCodeAt(end - 1)) &&
      isLabelCharacterAt(folded, end + 1)
    ) {
      dot = end;
      continue;
    }

    while (isLabelJoiner(folded.charCodeAt(end - 1))) {
      end -= 1;
    }

    return end;
  }
};

// If an unmatched dotted chain ended right before `://` (e.g. `foo.bar.https://x.com`), read
// again from the character before `http`/`https`, so the link with that scheme is found.
const rewindBeforeEmbeddedScheme = (
  folded: string,
  {
    candidateEnd,
    candidateStart,
  }: { readonly candidateEnd: number; readonly candidateStart: number },
): number => {
  const scheme = folded.startsWith("://", candidateEnd)
    ? /https?$/iu.exec(folded.slice(Math.max(candidateStart, candidateEnd - 6), candidateEnd))?.[0]
    : undefined;

  if (scheme === undefined || candidateEnd - scheme.length <= candidateStart) {
    return candidateEnd;
  }

  const start = candidateEnd - scheme.length;

  return start - characterBefore(folded, start).length;
};

/**
 * The links in `text`, in order, as X finds them: a valid domain with an
 * optional `http://` or `https://`, port, path and query, after a space,
 * punctuation or the start. A link without a scheme must be ASCII and not
 * follow `-`, `_`, `.` or `/`, and keeps its path only; a `t.co` link stops
 * after its slug.
 */
export const xLinksIn = (text: string): readonly XLink[] => {
  if (!text.includes(".")) {
    return [];
  }

  const folded =
    text.includes("ſ") || text.includes("K") ? text.replaceAll(asciiFolding, unfolded) : text;
  const results: XLink[] = [];

  let from = 0;
  let chainEnd = -1;

  while (true) {
    const candidate = nextHostCandidate(folded, from);

    if (candidate === undefined) {
      break;
    }

    const { before, firstDot, scheme, start } = candidate;
    const hostStart = start + scheme.length;
    let hostEnd: number;

    if (firstDot < chainEnd) {
      // Still in the chain of the previous link, which took its longest domain: only the
      // first label, which that link cut short, can make another one.
      hostEnd = domainEndAt(folded, {
        allowUnderscoreInPenultimate: false,
        dot: firstDot,
        labelStart: hostStart,
      });
    } else {
      chainEnd = chainEndAfter(folded, firstDot);
      hostEnd = findLongestValidDomainEnd(folded, {
        allowUnderscoreInPenultimate: false,
        candidateEnd: chainEnd,
        candidateStart: hostStart,
      });
    }

    if (hostEnd === -1) {
      from = rewindBeforeEmbeddedScheme(folded, {
        candidateEnd: chainEnd,
        candidateStart: hostStart,
      });
      continue;
    }

    urlTailPattern.lastIndex = hostEnd;
    const tailMatch = urlTailPattern.exec(folded);
    const tailLen = tailMatch !== null ? tailMatch[0].length : 0;
    const hasPath = tailMatch?.groups?.["path"] !== undefined;
    const end = hostEnd + tailLen;

    emitLinksOf(text, {
      before,
      end,
      folded,
      hasPath,
      hostEnd,
      hostStart,
      out: results,
      scheme,
      start,
    });

    from = end;
  }

  return results;
};
