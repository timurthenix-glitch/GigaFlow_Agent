/** One private message in, no model call or persistent storage. */
export function cutList(input: string) {
  const matches = [...input.matchAll(/(?<![\d:])(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?![\d:])/gu)];
  const example = "/cuts\n00:45 Убрать логотип\n00:10 Сделать музыку тише\n00:45 Оставить логотип";
  const guide = "Правки по таймкодам\n\nДобавь время перед каждой правкой или ответь командой /cuts на сообщение с правками. Я отсортирую их и отмечу разные замечания к одному кадру.\n\n";
  if (!matches.length) return {text:guide+example,entities:[{type:"pre",offset:guide.length,length:example.length}]};
  const clean = (s:string) => s.trim().replace(/^[—–:,;\s-]+|[,;\s]+$/gu,"");
  const groups = new Map<number,Map<string,string>>();
  let duplicates = 0;
  for (const [i,m] of matches.entries()) {
    const time = Number(m[1] ?? 0)*3600 + Number(m[2])*60 + Number(m[3]);
    const note = clean(input.slice(m.index!+m[0].length,matches[i+1]?.index)) || "Уточнить правку";
    const notes = groups.get(time) ?? new Map<string,string>();
    const key = note.toLowerCase().replace(/\s+/gu," ").replace(/\.$/u,"");
    if (notes.has(key)) duplicates++;
    else notes.set(key,note);
    groups.set(time,notes);
  }
  const pad = (n:number) => String(n).padStart(2,"0");
  const sections = [...groups].sort(([a],[b])=>a-b).map(([time,notes])=>{
    const stamp = (time>=3600 ? pad(Math.floor(time/3600))+":" : "")+pad(Math.floor(time/60)%60)+":"+pad(time%60);
    return stamp+(notes.size>1 ? " · сверить" : "")+"\n"+[...notes.values()].map(n=>"• "+n).join("\n");
  });
  const intro = clean(input.slice(0,matches[0].index));
  if (intro) sections.unshift(intro);
  const title = "Монтаж · таймкодов "+groups.size+(duplicates ? " · повторов "+duplicates : "");
  const body = sections.join("\n\n");
  const text = title+"\n\n"+body;
  if (text.length>4050) return {text:"Правок слишком много для одного ответа. Раздели список на две части и отправь каждую с /cuts."};
  return {text,entities:[
    {type:"bold",offset:0,length:title.length},
    {type:body.length>550?"expandable_blockquote":"blockquote",offset:title.length+2,length:body.length},
  ],...(body.length<=256 ? {reply_markup:{inline_keyboard:[[{text:"Скопировать правки",style:"primary",copy_text:{text:body}}]]}} : {})};
}
