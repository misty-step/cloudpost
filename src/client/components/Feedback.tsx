import { createContext, useContext, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, CircleCheck, MessageSquarePlus, X } from "lucide-react";
import { feedbackOptions, feedbackPage, messageLimit, type FeedbackKind } from "@shared/feedback";
import { Segment } from "./Segment";
import "../styles/inbox.css";

const OpenFeedback = createContext<()=>void>(()=>{});
const prompts = {
  idea: "What would make Cloudpost more useful?",
  correction: "What should we correct?",
  help: "What do you need help with?",
};

export function FeedbackButton({compact=false}:{compact?:boolean}) {
  const open=useContext(OpenFeedback);
  return <button type="button" className={compact?"icon write-us":"write-us"} aria-label="Feedback"
    aria-haspopup="dialog" title="Send feedback" onClick={open}>
    <MessageSquarePlus size={18} aria-hidden/>{!compact && <span>Feedback</span>}
  </button>;
}

export function Feedback({children}:{children:ReactNode}) {
  const ref=useRef<HTMLDialogElement>(null);
  const attempt=useRef<{body:string;id:string} | null>(null);
  const [category,choose]=useState<FeedbackKind>("idea");
  const [message,write]=useState("");
  const [email,address]=useState("");
  const [attach,include]=useState(true);
  const [error,fail]=useState("");
  const [state,set]=useState<"edit"|"sending"|"done">("edit");
  const busy=state==="sending";
  function open(){
    if(state==="done") set("edit");
    ref.current?.showModal();
    if (window.matchMedia("(pointer:fine)").matches) ref.current?.querySelector("textarea")?.focus();
  }
  async function submit(event:FormEvent){
    event.preventDefault();
    if(!message.trim() || busy) return;
    const fields={category,message:message.trim(),email:email.trim()||null,
      page:attach?feedbackPage(location.search):null};
    const body=JSON.stringify(fields);
    if(attempt.current?.body!==body) attempt.current={body,id:crypto.randomUUID()};
    set("sending");
    fail("");
    try {
      const response=await fetch("/api/feedback", {
        method:"POST",headers:{"Content-Type":"application/json"},referrerPolicy:"origin",
        body:JSON.stringify({...fields,id:attempt.current.id}),signal:AbortSignal.timeout(15000),
      });
      if(response.status!==204){
        fail(response.status===429 ? "Please wait a minute before sending again." :
          response.status===400 ? "Check the message and email address and try again." :
          "We couldn’t save your message. Please try again.");
        set("edit");
        return;
      }
      set("done");
      write("");address("");choose("idea");include(true);
      attempt.current=null;
    } catch {
      fail("We couldn’t confirm delivery. Check your connection and try again.");
      set("edit");
    }
  }
  return <OpenFeedback.Provider value={open}>
    {children}
    <dialog className="feedback-box" ref={ref} aria-labelledby="feedback-title"
      onCancel={e=>{if(busy) e.preventDefault()}}
      onClick={e=>{if(!busy && e.target===ref.current) ref.current.close()}}>
      <div>
        <div className="panel-bar">
          <h2 id="feedback-title">{state==="done"?"Thank you":"Send feedback"}</h2>
          <button type="button" className="icon" disabled={busy} onClick={()=>ref.current?.close()} aria-label="Close feedback"><X size={19}/></button>
        </div>
        {state==="done" ? <div className="feedback-sent">
          <p role="status"><CircleCheck size={23} aria-hidden/>Your message is in the Cloudpost inbox.</p>
          <button className="pill primary" autoFocus onClick={()=>ref.current?.close()}>Done</button>
        </div> : <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <Segment label="Feedback type" options={feedbackOptions} value={category} onChange={choose}/>
            <label>{prompts[category]}
              <textarea required rows={4} maxLength={messageLimit} value={message} onChange={e=>write(e.target.value)}
                placeholder={category==="correction"?"Include a source link if you have one.":undefined}/>
            </label>
            <label>Email for a reply <span>(optional)</span>
              <input type="email" autoComplete="email" maxLength={254} value={email} onChange={e=>address(e.target.value)}/>
            </label>
            <label className="feedback-page"><input type="checkbox" checked={attach} onChange={e=>include(e.target.checked)}/>Include a link to this page</label>
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <div className="feedback-send">
            <small>Only the Cloudpost team can see your message.</small>
            <button className="pill primary" disabled={!message.trim()||busy}>{busy?"Sending…":"Send"}<ArrowRight size={17} aria-hidden/></button>
          </div>
        </form>}
      </div>
    </dialog>
  </OpenFeedback.Provider>;
}
