// Quantized volumetric luminance (0..15) and Peal stream tone
// (0=silver-white crest, 1=Peal Blue, 2=Peal Lavender, 3=Peal Gold)
// grids extracted from bespoke 3:4 Nano Banana optical light-sculptures.

type AuthAsciiFieldId = "agent-aperture" | "prism-core";

export interface DecodedAuthAsciiField {
  readonly id: AuthAsciiFieldId;
  readonly levels: Uint8Array;
  readonly tones: Uint8Array;
}

export const AUTH_ASCII_COLS = 108;
export const AUTH_ASCII_ROWS = 86;
export const AUTH_ASCII_CELLS = AUTH_ASCII_COLS * AUTH_ASCII_ROWS;
export const AUTH_ASCII_CELL_ASPECT = 1.68;

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = new Int16Array(128).fill(-1);

for (let index = 0; index < BASE64_ALPHABET.length; index += 1) {
  const codePoint = BASE64_ALPHABET.codePointAt(index);

  if (codePoint !== undefined && codePoint < BASE64_LOOKUP.length) {
    BASE64_LOOKUP[codePoint] = index;
  }
}

const AUTH_ASCII_ENCODED: Readonly<Record<AuthAsciiFieldId, string>> = {
  "agent-aperture":
    "!1gc.RSSSSSRRRR!2o.TUUTSSRRRRRRRRR!2j.UVUTSRRRRR!4.RRRRR!2f.TVVUSSRRR!9.RRRSR!2b.SUWWVVV" +
    "VUUUUTS!6.RRRRSSR!27.RSWYYYWVUUTTTTUUUUSR!4.RRRSTSR!23.RTUWaZWVTTTSSRRRRSTTVVUTRRAARRSST" +
    "TSR!1x.RSTTTXaYXXXWWVVVVUTSRRRRSUUVVUUTSSSSSTTSSRR!1p.RRSTTTSUXbaZYWVUUTTUUWWWWWVVUUUUVW" +
    "WXXYXXXXXXWWVUUTSRR!1f.RRRSSSSSRSTYcbYWWVVUUTTSSSTUUWWXXYZaabbbbbbbbaZZZZZYXVVWVUTR!19.R" +
    "RRRRRRRRRRRVXbbYZZYXXXXnnnnXXXYYZabcccbcbbaZYXYZZXWVWXXWVSTUUUUSR!13.RRRRR!4.RRRATWXabba" +
    "ZWVUUUUUUVWXYprstttssrpYXXYZZXVVWXXWTTUVWUSRRSSTTR!11.RRRR!8.SUXVYccaXWWWnnnnnnoopqsttsq" +
    "pooYYYYWUVWXYUTVVWWSSTUVURRRRRRSS!z.SRR!8.SUWWUXbdaZaZXXWWmmmnoqsNsqpoYYXWWVVWnoUTVWYUTU" +
    "UXURSSTVSRAARRRRR!x.SSRR!6.SUVVTSWZdcrqXWVVVmmnopqtO7pnnmVVWWWWWUVmolTUnoSTUVWSRSTUTR!4." +
    "RRRR!w.TSRRRAAATUVUSSSVZattqXWXWWmmmn58+964nmmmmmlmmlmnmlmonUVYXSTUXURRTUUR!5.RRR!v.RUSR" +
    "RRASUUTSSSRWYWburZZYWVVlm358/85nmmmmmlm333434oonnpoWVonTUXXRSTTVR!5.RRR!v.RVTSRRTVUSSSRS" +
    "WYWXbtrroVVllmn58/7onmmlmmm4678999+9988rrqpYpYUVYURTTVS!5.RRR!w.VUSRUVTTSRRTXXVVprNsomnm" +
    "mm347/84mmWWmn4r9N887777778899tttrqpXWYTSTVT!4.RRRR!w.UVTTWVTTRRWXVUTXprOsoolmmm359+pnWV" +
    "VWortrponmmmmmmm3335prsstscpXYTTWVARARRRR!x.SWVVWVTSTWWUTSWpnqssq3nllm46N7YWVVWYZYWVVVVV" +
    "VWVWlnknlnnnqprtstcZYUVWRRRRRSR!x.RUWXXWTTXWUTSUpWmprO65mmmm3pNqXWVUUV2562UTVXXXnnmmmmmm" +
    "nlYYXqrqttbZVXURRRSTR!y.RWYZXUXXVTSUomVmppO95olmmnosrWUy146799764mkYarsqo33nlmlXXWXappsc" +
    "caXWTRRST!10.UWaYWYXVTUYWVUonos+743mmmnabjo98rqqqqqqr88njZasN9643nlXWVWYYWZbadbXWRSTT!10" +
    ".TTZaXZYWUYXVTlomnp9+74nlWWYZz797bYVTTVor7N6yVWnq8O96omnmVWnnVXaYZcaYTSTS!10.STUZaaZWXYW" +
    "VUomlmo59+7omVVWWz565ZTRRxxSZ575yVVWXnp++74nmlmoVVXZXXaaaYTTS!10.STSVZbcYYZXVmnmVmm359+7" +
    "3nVVVz675aTRRRRTa575zXWWWmn69+6omlnmTVWYVWYaYbWTT!10.STSSXZcbZaYWYXVVWWln47O9roWWy7O7rpW" +
    "UUWpr7O70aYWWmn459+qnnoUUVXWTVXZWZaUU!10.SSRRUXYcbcbXZZWVXXlnmn58sscaVX6777rrrq7786mkcan" +
    "nmm346+topmUVnmSTVXXUXZXVR!z.TSRRSVWWbctqZrYWYXUmlmmmmorrbYVV35899753kiVXrtonmmmn48OqpmW" +
    "oWSTUVXVTWYXWTR!x.RSRRRRSWUXaadsssopplnllmlmmnnWXWVUU03nlWVVVWXqt53mmmm45NspmonSTUVXVSTV" +
    "XWVVS!x.RRRAARAVVTWZZstttqqpnolnknlnlWVVVWWXYaaYWVVmo8N53mmmnmpsNqooTUUWXTRSTUWUTWU!w.RR" +
    "RR!4.UVTSXYXZrsttts765534mnnnooqrstqnmmlmmp+853mmVVoqrOrqVUWXVSRSTTVVRSVV!w.RRR!5.TVTSSX" +
    "XUXZprstsN+9989899999864mllmmn59+6omllWYposuroVXXURRSSTUVSRRTVR!v.RR!6.SVTSSTYVTVZXnpqqp" +
    "q7788777643mlmmmm359/64mmWWWWXqttbWYXSRRRSTVURARRTUR!v.RR!6.RUTSRRWXUSVoWVnpnmnonmmmmmnm" +
    "lllm3469+7onmmVVVXZbruaYWSSSTUUURAAARRSUR!v.RRRR!4.RUUTRRTXUTSUoVTUonllmmmmVlVWmmmn68O9p" +
    "nmlllWWYZopttZXSTUVVUR!5.RRST!x.RRRR!4.SVTSSRVWUTSWnVUUnoWUVWWXXmmnopr9NsponnnnnnmWWYsdb" +
    "XUVWVT!8.RRSR!y.SRRRRRRRVUTTSTXVUTSWXWVUVnYXWWXYpqrsNtsponmVUUUUVVXZbbcZVWVT!9.RRRR!z.RS" +
    "SSRRRRSVVUTSUWWWUTWYYXWWXYZaqrstttsqpYXXnmWWWXYYZYZcbXWUAAAR!5.RRRR!13.RSUUTTSSVWWWUUXYY" +
    "YWWYZaaqqrssttrqYXWWVllllllVVVVXZccYWSRRRRRRRRRRRR!17.RSUUVVVVXYZZYYZabbbbbccccbaZZYYXWW" +
    "VUTTSSTTUUWYabbZUSRRSSSSRRRR!1e.RSTUUVWXXYYYZZZZZYXXWVUUTUUUUVWWWWWWWWXXYYZaYUSSTTSSRR!1" +
    "o.RRSTTTSSSSSTTUVVVVUTSRRRRRSSTUUUVVWYaZTTTTRR!1w.RSTTSRRRAAARSTUVVUTSSSSSSSTTVXZaWUTS!2" +
    "3.RTTRRRR!6.STUVUUUUUVWWXXXWTS!27.RSSRR!9.RSSTTUUUUVWVS!2b.RSRRR!a.RRRRTVWU!2f.RRRR!6.RR" +
    "RRSTUVU!2j.RRRRRRRRRRSTUUT!2o.RRRRSSSSSR!1jc.",
  "prism-core":
    "TTVUSTRRRRRRRSUS!2k.TUVTSTRRRRRRRTUR!2k.TUVTTSRRRRRRSTT!2l.TVUTTSRRRRRRSUS!2l.TVUTTSRRRR" +
    "RRTUR!2l.UVVTTSRRRRRRTU!2m.UWVUTSRRRRRRTU!2m.UWVUUSRRRRRRUU!2m.UWWUUTRRRRRRUU!2m.UVXUUTR" +
    "RRRRSUU!2m.VVXVUURRRRRSUV!2m.VVYWUVRRRRRSUVR!2l.UUYXUVSRRRRRUWR!2l.TUXYUWTRRRRRUWTR!2k.S" +
    "UWZVWVSSRRSTWUR!2k.RTWZXWWTSSSSTVWS!28.RRRRRRRRRRRRRSWXZWWVRSSSTUXUAR!1v.RAAARRRSSTTTTTT" +
    "TTTTSSSSRRVWaYWXSSSSTUXXRR!1r.RRRRRRSTUVWWWWWVVVVUUUUUUUURRTVYaWYVSTSTUXZTRRR!1m.RRRRRRT" +
    "UWXYXXWVUUTSSSSSSRRRRSSRRSUXaYXYTTTTTWZXSRR!1k.RRRRRTVnYYXWVUTSSTTTUUUUTTTSSSRRRSSSWXbXY" +
    "XSTTTVXaVRRR!r.SUVVVVWVUSR!f.RRRRSUnopXVUTTVWYZaabbbbbaaaZZYYWWSRSRUWabWZVTUTVWZZSSRR!m." +
    "RSWbNOdZZYXWnoonljB!9.RRRRSlopoWUUVXabcddccbaaZZZZZZZZZZaaVSSSSUYbZXZUUUUVXaWSRR!k.RUVXa" +
    "ccaYXnmmllnoomkWWTRAAARRRRRSlppnVUWprtttsbaZZYYXXWWWVVVVVVVVWUVSSSSWYcZYZUUUUWXZVAR!i.SU" +
    "WVUVVVUTUUmmVUSSjkVVXbZYljRARRSkppnVVorNutsrqqpZpYYYYYXXXXWWVVUUUUSUVSSSTVZcYZZUVUVVXZSR" +
    "R!f.TXZYllUTSSTUVUklkixjzxRSTWYaqqnkSToqoVVqtOtsrrqqppooXXWWWWVVWWWmXXnXWVTSVVSSTTXZcYZZ" +
    "UVUUVXYT!c.RRUXYarollVW23nmWVjjzzijklnnXXXYooooopqnmrOOtssrqpoYXWWVVVUUUUUUUUUUUUllmnRTS" +
    "UVSSSUWadZaZUVVUUXYSRR!6.RklVXYVVWUTSTTT0010UVXYnoooprsrZYWVlmppsOsrrttssrqoYXXWWWWWWWWW" +
    "VVUUTTSSTTjjjkARTSVWTSTTXadaaaVVUUUWXTARAARjnnYWXYUUT!b.RjlmooooXVUUkkUUUWqpoqtsrstqqpYY" +
    "YZppooXXWVVVVVVVVVUUTSRSijAAATTUWUSTUWadaabWVVUUWYTRTVpqooXYZUVS!9.RlnnmlkjSjlnoXVkUUTor" +
    "pXosONssrqZoopomlUSRRR!8.RRSijkUTSR!4.TTUWUTTTWZdbabXVVUUVYY3rqmXYXZXWRAAAxAAxRj26roonmk" +
    "TTiiSkYaZWWYbonptNttsqZYZappojARRRRRRRR!b.RSjk!5.RTTWWTTUVZdcabZWWTZO6rpnoYYabaSAxxxxz22" +
    "35N7nmnnonllVTiiSVZaabooqOtssqqpZaaaYZpqWR!s.RTUVXVTUVXbdbbbXpPrpbbaZooaNTAAxy27+N5otNr7" +
    "654opppXVVWXWobbaprutdrZYobqoVTTVabaW!u.TTVWWUUUWaddbbssZZZZaZXYOXASkm689+73op68+//8onnn" +
    "nmVVWadpprrsrrrqZZZXZUUUTTUZqqV!u.RTTWXVUUVYbcaabbZYXWWXabkVWXaqo4pmlkk148852jxARikUUaNZ" +
    "XppsONcaabbWSWWVUTUUVXWoS!u.RSUUXXVUUVZZabbbaXWVXZZYWWYYpopojkkl231yxxRRRRRRlsspXYpsOtca" +
    "ZaYXonXXUUUVVUWUll!w.RSUVXXUVZXabdccbZYaZYXXXnlmpZYWVkjRBxxRRRRRSUoOtmTnprOdbpqcZVUUWooW" +
    "UVVUTlkUW!y.RTUVXYYXYWZbdcccbYWVWYYZooYWTRAARRRRRRSiVosOrVTUXYtsdbqssmUUTTlp87XTjjVWZX!1" +
    "0.STUXXYYVVWYbbbaZZYYaZZaanmlUjjijjjklmorttoTTUXYdddZarsqnVUTTVZ4852iiVYbY!11.RRVZZYWWWY" +
    "XZZZZccrppqbXVWnnnmmmmnnprttrmSTSXXstdaYYTYomUTUTWZUWnlmjVatqRR!z.RASabXUWZXWXWWYcdbcsra" +
    "aponnnnopqsttsroUSSTWYbddbYYTRmXXUTkzXZUTllUWnssqRR!10.RRoonknonnYXYYoprtOOrOOOuuuuONtrq" +
    "qpWSSSSVYaddcZZTSRlVUnl00rojjijWVorpoR!13.VWmo57okVWXWop9OOOqoqqqqqppoopoWSSSSSUYZdddZYU" +
    "RRRUljkY45smkjiiUYYYXX!14.UYnp97kjjkUV2sO7ppqlWWXXnoooWUSRSSSSVYZdddZZTSRRRlljz2oqolUjjj" +
    "TVZZWU!14.UWaZ60TTTTjmmonlmnXVWWmmVkTSRRRRSSSVZacddaYURRRRxm4259r1kkiiTTkppoYU!14.lmYZYU" +
    "TTSTlpronjjkVRRRRRRRRRRRRSSSXaadddaYTSRRRRx399++r4UTijjj5O71WW!14.mnqnXXjiTTmr32nmikVRRR" +
    "RRRRRRRRSSUYabdddaXTRRRRRRx2++76mnWjUTjn7753mn!14.ZacYllljSTYZz0jUWVWRRARRRRRRSSSWaabddc" +
    "ZXSSRRRRRRBn55poonnkklnn45jmppR!13.ZdcVkmklUUYYTUTSVXWAARRRRRSRSUZaadddcZWTRRRRRRRAiooom" +
    "oonnmnnlmojAlaaS!13.37pkSTnnpnpnSUTUmoqnTRRRSRSUYaabdedbYWSSRRRR!4.mpnnnnjkonWVlmiRRUZXT" +
    "!13.25mkTTzn79qlSSTUmqppXWTSTVZaZaceecaZUSRRRRAARSlnomnnnjSTXXmnliRSSVWVT!13.lklljkkllno" +
    "nVjTkmoYXTVYabaZaceedbaXTRiRRARiUlmooolkmliSUXWWkRSSSSWUVR!j.SR!i.VWVWjl10UTmonommlmooZa" +
    "baabceOebZZXSSRRxzmmmlkjnpooXZVVVXXUSSSRRRiWUV!k.TTjiRR!e.jplmlkUTUUVWTWYapqrscaZaceOOca" +
    "aaURRj037842klmmpoopanWVUZoiRSyz0zlmWj!k.RRSSTUTTSSRR!9.m65pjTTUVWZXYqrcbrrbcdOOONaabppX" +
    "Xnn7+/+97qqmp+988nkSAzs4z012222onU!l.jiSRRRSTTUUVVUUUUUUUUUqssqYYZZaatpYZZarsdOOPNqabanl" +
    "nppqo4578stOZ59/950RAAA7833344446O3x!l.ijjjjjTSSSSSTTUVVVWWXXXacbbZYYYYqrpqcdddOOtrbbaWT" +
    "TUVmmoommnn6O63342z!5.3843333465/6yx!l.mWlUTTjkUTUUUUUUUUUVVVWWYbaabaaabdtsdeOOspoqrrpnU" +
    "Tijjjkmoo4784kixAAx!4.knp2lmkn6562xx!m.VVWnnXmWmVVVVVVVVVVVWWXXYZabbccccdOPOsaYYaqpWVlno" +
    "nmjSTklmmomi!9.RTjnolnn5620xAx!n.TTTTUUVWWWXXnnXYYoooYZpZqqqrsstOOOOsroYarqXUUVUVnooooom" +
    "lkj!b.RUSmoln342y!s.UUUUUUUUUVVVWWWWXXYYYZZaqrsttutsrqprtssqomVWYZbccaYYonXXVUkk0zyyiiTT" +
    "VVknYVllj!v.XXXXXWWWWXXXXYYYZZaabcsdddcbaYWUVXprrqonXXXXXZZYXWVTjjjjlmmm22lkUUmZqomlSS!y" +
    ".XXYZZaaaaaabbbbbccccbbaZYWVUUVWYZZnVSSknabbankjiTUVUjk11kkkjRSijUUnqokR!11.SSTTUUVWWWXX" +
    "XXXXWWVVUUTTTUVXYZpoVTRRRRARjmoq84mmVVUUjk12kkjj12mlUVVT!14.RRRRRRRRRRSSSSSSSSSTUUVWXYYY" +
    "mVTSRRRRRR!4.xz23lmopnmlmmmno7998olUS!16.SSSRRRSSSSSSTTUUVVWXXXXXWVTSRRRRRR!b.RjmoppoWXY" +
    "apsP/850x!18.TTTTUUUUUUVVVVVVVVVVUTTSRRAARRR!h.RRTUVWmmmm1zx!1b.RRRSSSSSSTTTTTTSSSRRR!2f" +
    ".RRRRRRRRRRRRRR!1km.",
};

interface RunToken {
  readonly nextCursor: number;
  readonly skipCount: number;
}

const parseZeroRun = (encoded: string, cursor: number): RunToken | null => {
  const endDot = encoded.indexOf(".", cursor + 1);
  if (endDot === -1) {
    return null;
  }

  const runLength = Number.parseInt(encoded.slice(cursor + 1, endDot), 36);

  return {
    nextCursor: endDot + 1,
    skipCount: Number.isFinite(runLength) && runLength > 0 ? runLength : 0,
  };
};

export const decodeAuthAsciiField = (
  id: AuthAsciiFieldId,
  encoded: string = AUTH_ASCII_ENCODED[id],
  totalCells: number = AUTH_ASCII_CELLS,
): DecodedAuthAsciiField => {
  const levels = new Uint8Array(totalCells);
  const tones = new Uint8Array(totalCells);
  let cursor = 0;
  let writeIndex = 0;

  while (cursor < encoded.length && writeIndex < totalCells) {
    if (encoded[cursor] === "!") {
      const token = parseZeroRun(encoded, cursor);
      if (token === null) {
        break;
      }

      writeIndex = Math.min(totalCells, writeIndex + token.skipCount);
      cursor = token.nextCursor;
      continue;
    }

    const code = encoded.codePointAt(cursor) ?? 0;
    const packed = code < BASE64_LOOKUP.length ? (BASE64_LOOKUP[code] ?? 0) : 0;

    if (packed > 0) {
      levels[writeIndex] = packed % 16;
      tones[writeIndex] = Math.floor(packed / 16) % 4;
    }

    writeIndex += 1;
    cursor += 1;
  }

  return { id, levels, tones };
};
