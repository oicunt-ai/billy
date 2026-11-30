export type IdentityNotice = "authorization-denied" | "authorization-unavailable" | "authorization-failed" | "signed-out" | "product-signed-out" | "sign-out-unconfirmed" | null;
export type IdentityEntryStatus = "checking" | "required" | "denied" | "unavailable" | "signing-out" | "logout-unconfirmed";

export function identityEntryCopy(status: IdentityEntryStatus, notice?: IdentityNotice, reauthorization = false) {
  const title = status === "checking" ? "Checking your account" : status === "unavailable" ? "OICUNT Accounts is temporarily unavailable" :
    status === "denied" ? "BILLY access is unavailable" : status === "signing-out" ? "Signing out" :
      status === "logout-unconfirmed" ? "Sign-out needs attention" : reauthorization ? "Continue your session" : "Sign in to BILLY";
  const description = status === "checking" ? "Verifying your OICUNT account…" : status === "unavailable" ?
    "We could not verify your account right now. Your account has not been signed out." : status === "denied" ?
      "This OICUNT account does not currently have access to BILLY. Contact your account administrator if you think this is a mistake." :
        status === "signing-out" ? "Your sign-out is being confirmed…" : status === "logout-unconfirmed" ?
          "BILLY is paused because sign-out could not be confirmed. Retry your BILLY sign-out from Account settings." :
            reauthorization ? "Your short-lived BILLY session has expired. Continue with OICUNT Accounts; an active Accounts session can take you straight back." :
              "Continue securely with your OICUNT account. Your password is entered only on OICUNT Accounts.";
  const message = notice === "authorization-denied" ? "This OICUNT account is not authorized to use BILLY." :
    notice === "authorization-failed" ? "Sign-in could not be completed. Start again to create a fresh secure sign-in request." :
      notice === "authorization-unavailable" ? "OICUNT Accounts could not complete sign-in. Please try again in a moment." :
        notice === "signed-out" ? "You have signed out of OICUNT Accounts and BILLY." :
          notice === "product-signed-out" ? "You have signed out of BILLY. Your OICUNT Accounts session remains active." :
            notice === "sign-out-unconfirmed" ? "OICUNT sign-out could not be confirmed. Your BILLY access remains paused." : description;
  return { title, description, message };
}
