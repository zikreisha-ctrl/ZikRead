const names: Record<string, string> = {
  H2SO4: 'sulfuric acid', H2O: 'water', CO2: 'carbon dioxide', NaCl: 'sodium chloride',
}
const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const operators: Record<string, string> = {
  '\\times': 'times', '\\cdot': 'times', '\\div': 'divided by', '\\le': 'less than or equal to',
  '\\leq': 'less than or equal to', '\\ge': 'greater than or equal to', '\\geq': 'greater than or equal to',
  '\\neq': 'does not equal', '\\approx': 'is approximately', '\\pi': 'pi', '×': 'times', '÷': 'divided by',
  '=': 'equals', '<': 'is less than', '>': 'is greater than', '+': 'plus', '-': 'minus', '/': 'divided by',
  '≤': 'is less than or equal to', '≥': 'is greater than or equal to', '≈': 'is approximately',
}

export function speakable(text: string) {
  return text
    .replace(/[₀-₉]/g, char => String(char.charCodeAt(0) - 8320))
    .replace(/\$\$([\s\S]+?)\$\$|\$([^\n$]+)\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)/g,
      (_match, ...args) => String(args.slice(0, 4).find(Boolean))
        .replace(/\\(?:d?frac|tfrac)\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, 'the fraction $1 over $2')
        .replace(/\\sqrt\s*\{([^{}]+)\}/g, 'the square root of $1')
        .replace(/\^\s*(?:\{([^{}]+)\}|([\w-]))/g, (_m, a, b) => (a ?? b) === '2' ? ' squared' : ' to the power of ' + (a ?? b))
        .replace(/_\s*(?:\{([^{}]+)\}|([\w]))/g, (_m, a, b) => ' sub ' + (a ?? b))
        .replace(/\\(?:left|right|mathrm|text)\b|[{}]/g, '')
        .replace(/\\[a-z]+|[×÷=<>+\-/≤≥≈]/g, token => ' ' + (operators[token] ?? token.slice(1)) + ' '))
    .replace(/\b(?:NaCl|(?:[A-Z][a-z]?\d*){2,})\b/g, formula => {
      if (!names[formula] && (!/\d/.test(formula) || !/^(?:[CHONSFPKIB]|Na|Cl|Ca|Mg|Fe|Cu|Zn|Br|Al|Si|Li|Mn|Ag|Ba|Pb)(?:(?:[CHONSFPKIB]|Na|Cl|Ca|Mg|Fe|Cu|Zn|Br|Al|Si|Li|Mn|Ag|Ba|Pb)|\d)+$/.test(formula))) return formula
      const spelled = [...formula].map(char => /\d/.test(char) ? digits[Number(char)] : char.toUpperCase()).join(' ')
      return names[formula] ? names[formula] + ', ' + spelled : spelled
    })
    .replace(/[^\S\n]+/g, ' ').trim()
}

export function sentences(text: string) {
  // Line breaks also mark source bullets and edited script paragraphs.
  const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })
  return text.split(/\r?\n/).flatMap(line => [...segmenter.segment(line)].map(item => item.segment.trim())).filter(Boolean)
}
