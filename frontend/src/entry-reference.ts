import {Node} from '@tiptap/react';
import {Marked} from 'marked';

type ReferenceNames = Readonly<Record<string, string>>;

const tag = /@([\p{L}\p{N}\p{M}_-]+)(?![\p{L}\p{N}\p{M}_-]|\.[\p{L}\p{N}_])/u;
const attachedToWord = /[\p{L}\p{N}\p{M}_./@\\:%+-]$/u;
const references = new RegExp(
  '(?<![\\p{L}\\p{N}\\p{M}_./@\\\\:%+-])' + tag.source,
  'gu',
);

function titleFor(tagText:string, names:ReferenceNames) {
  const handle = tagText.slice(1).toLowerCase().normalize('NFC');
  return Object.hasOwn(names, handle) ? names[handle] : undefined;
}

function referenceTokenizer(names:()=>ReferenceNames) {
  return {
    name:'entryReference',
    level:'inline' as const,
    start(source:string) {
      for (const match of source.matchAll(references)) {
        if (titleFor(match[0],names())) return match.index;
      }
      return -1;
    },
    tokenize(source:string,tokens:{raw?:string}[]) {
      const match = tag.exec(source);
      if (!match || match.index !== 0 || attachedToWord.test(tokens.at(-1)?.raw || '')) {
        return undefined;
      }
      const title=titleFor(match[0],names());
      return title ? {type:'entryReference',raw:match[0],title} : undefined;
    },
  };
}

export function renderReferenceMarkdown(markdown:string,names:ReferenceNames) {
  const {tokenize,...options}=referenceTokenizer(()=>names);
  const parser=new Marked({extensions:[{
    ...options,
    tokenizer:tokenize,
    renderer(token) {
      const text=document.createElement('span');
      text.textContent=String(token.title);
      return text.innerHTML;
    },
  }]});
  return parser.parse(markdown,{async:false});
}

export function entryReference(names:()=>ReferenceNames) {
  return Node.create({
    name:'entryReference',
    group:'inline',
    inline:true,
    atom:true,
    addAttributes() {
      return {raw:{default:'',rendered:false}};
    },
    parseHTML() {
      return [{tag:'span[data-entry-reference]',getAttrs:element=>({
        raw:element.getAttribute('data-entry-reference') || '',
      })}];
    },
    renderHTML({node}) {
      const raw=String(node.attrs.raw);
      return ['span', {'data-entry-reference':raw,title:raw}, titleFor(raw,names()) ?? raw];
    },
    renderText({node}) {
      const raw=String(node.attrs.raw);
      return titleFor(raw,names()) ?? raw;
    },
    markdownTokenizer:referenceTokenizer(names),
    parseMarkdown(token) {
      return {type:'entryReference',attrs:{raw:token.raw}};
    },
    renderMarkdown(node) {
      return String(node.attrs?.raw ?? '');
    },
  });
}
