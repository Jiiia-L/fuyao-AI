// Course publishing rules shared by the HTTP server and offline preview.
export function coursePlan(c) {
  return c.draft || {title:c.title, notice:c.notice||'', lessons:c.lessons.map(
    ({id,title,body,task,due,resource})=>({id,title,body,task,due:due||0,resource:resource||''})
  )}
}

export function editPlan(c,b) {
  const plan=JSON.parse(JSON.stringify(coursePlan(c)))
  const text=(x,n,required=false)=>{
    if(typeof x!=='string'||x.trim().length>n||(required&&!x.trim())) throw Error('请填写完整并检查内容长度')
    return x.trim()
  }
  const index=plan.lessons.findIndex(x=>x.id===b.lid)
  if(b.kind==='info'){
    plan.title=text(b.title,80,true)
    plan.notice=text(b.notice,1200)
  } else if(b.kind==='lesson'){
    const task=text(b.task,2000)
    const due=b.due||0
    if(due && (!task || !Number.isSafeInteger(due)|| due<1||due>253402300799000)) throw Error('请先填写作业，再设置有效截止时间')
    let resource=text(b.resource,1500)
    if(resource){
      let url
      try {url=new URL(resource)} catch {}
      if(!url||url.protocol!=='https:'||url.username||url.password) throw Error('资料请使用完整的 HTTPS 链接')
      resource=url.href
    }
    if(b.lid && index<0) throw Error('未找到课节')
    const id=b.lid || Math.min(0,...plan.lessons.map(x=>x.id))-1
    const lesson={id,title:text(b.title,80,true),body:text(b.body,20000,true),task,due,resource}
    if(index<0) plan.lessons.push(lesson)
    else plan.lessons[index]=lesson
  } else {
    if(index<0) throw Error('未找到课节')
    if(b.kind==='remove') plan.lessons.splice(index,1)
    else {
      const to=index+(b.kind==='up'?-1:b.kind==='down'?1:0)
      if(to<0||to>=plan.lessons.length||to===index) throw Error('无法移动到这个位置')
      plan.lessons.splice(to,0,plan.lessons.splice(index,1)[0])
    }
  }
  return plan
}

export function validatePlan(original,plan,used) {
  for(const before of original) {
    const item=plan.lessons.find(l=>l.id===before.id)
    if((!item||item.task!==before.task) && used(before.id))
      throw Error('「'+before.title+'」已有学习记录，不能删除或换题，请另加课节')
  }
}
