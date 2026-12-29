const inputSchema = {type:'object',properties:{},additionalProperties:false}
export function registerActions(getTrip,getPlan){
  return [
    {name:'read_trip',description:'Read the current synthetic party limits and disruption. Times are local minutes after midnight.',effect:'read',inputSchema,handler:getTrip},
    {name:'inspect_plan',description:'Read the verified match, backup at Alder, same-pier recovery and rejections. Requires an approved search. Never reserves seats.',effect:'read',inputSchema,handler:getPlan}
  ]
}

export function ferryActions(read){
  return [{name:'read_sailings',description:'Read the current pier, group, accessibility and gate filters and matching sailings on the ferry page.',effect:'read',inputSchema,handler:read}]
}
