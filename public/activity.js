// Runs only when Discord launches the game as an Activity (the URL carries frame_id).
// The SDK is vendored at /vendor/ because the page's CSP allows scripts from this origin only.
// ready() waits forever when no Discord client answers (for example, a frame_id link opened in an ordinary tab).
// The game starts only after sign-in settles, so the wait is bounded.
export const discordReady=(sdk,ms=8000)=>Promise.race([sdk.ready(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Discord did not answer.')),ms))]);
export async function signInWithDiscord(api) {
  const {DiscordSDK}=await import('/vendor/discord-embedded-app-sdk.js');
  const {clientId}=await api('/activity/config');
  const sdk=new DiscordSDK(clientId);
  await discordReady(sdk);
  const {code}=await sdk.commands.authorize({client_id:clientId,response_type:'code',state:'',prompt:'none',scope:['identify']});
  const session=await api('/activity/session',{method:'POST',body:{code}});
  await sdk.commands.authenticate({access_token:session.accessToken});
  return {token:session.token,csrf:session.csrf,user:session.user};
}
