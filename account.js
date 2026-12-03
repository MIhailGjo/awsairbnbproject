// account.js: log in, create an account, show the user's info, log out.
// Passwords are handled by Cognito (the user pool), never by our own code.
// Once Cognito says the password is right it gives us a token, and we send
// that token to the "customerdata" Lambda, which looks the user up in Aurora.

// Web address of the customerdata Lambda
const ACCOUNT_URL = "https://ihl3rckvuaz5qehskeh2btpvhu0yxfeh.lambda-url.us-east-1.on.aws/";

// Cognito user pool settings (Cognito console -> User pools -> App clients)
const COGNITO_REGION = "us-east-1";
const COGNITO_CLIENT_ID = "5pv72ombm74c37snu4dc13ss09";

// Key the logged-in user is saved under in the browser
const USER_KEY = "user";

// --- Page elements ---
const authCard = document.getElementById("authCard");
const profileCard = document.getElementById("profileCard");
const loginForm = document.getElementById("loginForm");
const signupForm = document.getElementById("signupForm");
const confirmForm = document.getElementById("confirmForm");
const authMsg = document.getElementById("authMsg");

// Send a request to the Lambda, e.g. { action: "login", token: "..." }
// The login token gets added to every request so the Lambda knows who you are
async function accountApi(body) {
  const token = body.token || loadUser()?.token;
  const res = await fetch(ACCOUNT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, token }),
  });
  const data = await res.json();
  if (res.status === 401 && loadUser()) {
    // token ran out (they last 1 hour), so log out and ask for the password again
    saveUser(null);
    render();
    authMsg.textContent = "Your login expired, please log in again.";
  }
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data; // the user: { user_id, name, email, home_city, member_since }
}

// --- Cognito ---
// Talks to Cognito's API directly with fetch, so no extra library is needed.
// action = "SignUp", "ConfirmSignUp", "InitiateAuth" ...
async function cognito(action, params) {
  const res = await fetch(`https://cognito-idp.${COGNITO_REGION}.amazonaws.com/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": "AWSCognitoIdentityProviderService." + action,
    },
    body: JSON.stringify({ ClientId: COGNITO_CLIENT_ID, ...params }),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.message || "Login service error");
    err.code = (data.__type || "").split("#").pop(); // e.g. "NotAuthorizedException"
    throw err;
  }
  return data;
}

// email + password -> access token
async function getToken(email, password) {
  const data = await cognito("InitiateAuth", {
    AuthFlow: "USER_PASSWORD_AUTH",
    AuthParameters: { USERNAME: email, PASSWORD: password },
  });
  return data.AuthenticationResult.AccessToken;
}

// the account that's waiting for its email code (between step 1 and 2)
let pending = null;

// --- Remember who's logged in (stays after reloading the page) ---
function loadUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY));
  } catch {
    return null;
  }
}

function saveUser(user) {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch (err) {
    console.log("couldn't remember login", err); // e.g. private browsing
  }
}

// Put the user's info from the database into the profile card
function showProfile(user) {
  const name = user.name || "";
  document.getElementById("profileAvatar").textContent = name ? name[0].toUpperCase() : "?";
  document.getElementById("profileName").textContent = name;
  // "2026-10-21" -> "Member since 2026"
  document.getElementById("profileSince").textContent =
    user.member_since ? "Member since " + user.member_since.slice(0, 4) : "";
  document.getElementById("profileEmail").textContent = user.email;
  document.getElementById("profileCity").textContent = user.home_city || "—";

  // "My reservations": one line per Airbnb, each with an Unreserve button
  const airbnbs = user.airbnbs || [];
  document.getElementById("profileAirbnbs").innerHTML = airbnbs.length
    ? airbnbs.map(a => `<li>
        <div>
          <strong>${esc(a.formatted_address)}</strong>
          <span>$${esc(a.price_per_night)} / night · ${esc(a.beds)} beds · ${esc(a.baths)} baths</span>
        </div>
        <button type="button" class="btn-outline" data-unreserve="${esc(a.address)}">Unreserve</button>
      </li>`).join("")
    : "<li class=\"empty\">None yet. Search for an Airbnb and click Reserve.</li>";
}

// Unreserve: clicking any Unreserve button in the list
document.getElementById("profileAirbnbs").addEventListener("click", async e => {
  const btn = e.target.closest("[data-unreserve]");
  if (!btn) return;
  const user = loadUser();
  const address = btn.dataset.unreserve;
  btn.disabled = true;
  btn.textContent = "Removing...";
  try {
    const data = await accountApi({ action: "remove_airbnb", user_id: user.user_id, address });
    user.airbnbs = data.airbnbs; // the updated list from the database
    saveUser(user);
    showProfile(user);
    // if that Airbnb is the search result on screen, it can be reserved again
    if (address === shownAddress) showAddButton(address, false);
  } catch (err) {
    btn.disabled = false;
    btn.textContent = "Unreserve";
    alert(err.message);
  }
});

// --- "Reserve" button under the search result ---
let shownAddress = null;   // the address of the search result on screen
let shownReserved = false; // whether the search said it's reserved

// Show the right button for this address:
// "Reserve", "✓ Reserved" (yours), or "Join waitlist" (someone else's)
function showAddButton(address, reserved = shownReserved) {
  shownAddress = address;
  shownReserved = reserved;
  const box = document.getElementById("addAirbnb");
  if (!box) return; // no search result on screen

  const user = loadUser();
  const mine = !!user && (user.airbnbs || []).some(a => a.address === address);

  if (mine) {
    box.innerHTML = '<button type="button" class="save" disabled>✓ Reserved by you</button>';
  } else if (reserved && !user) {
    box.innerHTML = "<small>Already reserved. Log in to join the waitlist.</small>";
  } else if (reserved) {
    box.innerHTML = `<small>Someone already reserved this one.</small>
      <button type="button" class="btn-outline" id="waitlistBtn">Join waitlist</button>`;
    document.getElementById("waitlistBtn").addEventListener("click", () => joinWaitlist(address));
  } else if (!user) {
    box.innerHTML = "<small>Log in to reserve this Airbnb.</small>";
  } else {
    box.innerHTML = '<button type="button" class="save" id="addAirbnbBtn">Reserve</button>';
    document.getElementById("addAirbnbBtn").addEventListener("click", () => reserve(user, address));
  }
}

// Join waitlist: the Lambda adds your email to the line in DynamoDB.
// When the person who has it unreserves, SQS gives it to the next one in line (and SNS emails them)
async function joinWaitlist(address) {
  const btn = document.getElementById("waitlistBtn");
  btn.disabled = true;
  btn.textContent = "Joining...";
  try {
    const { position } = await accountApi({ action: "join_waitlist", address });
    document.getElementById("addAirbnb").innerHTML =
      `<small>You're #${position} on the waitlist. We'll email you if it opens up.</small>`;
  } catch (err) {
    document.getElementById("addAirbnb").innerHTML = `<small class="add-error">${esc(err.message)}</small>`;
  }
}

// Click Reserve: save it to the user (Aurora) and mark it in DynamoDB, through the Lambda
async function reserve(user, address) {
  const btn = document.getElementById("addAirbnbBtn");
  btn.disabled = true;
  btn.textContent = "Reserving...";
  try {
    const data = await accountApi({ action: "add_airbnb", user_id: user.user_id, address });
    user.airbnbs = data.airbnbs; // the updated list from the database
    saveUser(user);
    showProfile(user);
    showAddButton(address, true);
  } catch (err) {
    if (err.message === "Already reserved") {
      showAddButton(address, true); // someone else got it first
    } else {
      btn.disabled = false;
      btn.textContent = "Reserve";
      btn.insertAdjacentHTML("afterend", `<small class="add-error">${esc(err.message)}</small>`);
    }
  }
}

// Switch the page between "logged in" and "logged out"
function render() {
  const user = loadUser();
  authCard.hidden = !!user;     // forms only when logged out
  profileCard.hidden = !user;   // profile only when logged in
  if (user) showProfile(user);
  if (shownAddress) showAddButton(shownAddress); // update the button for the new state
}

// Show the Log in or Create account form
function showForm(form) {
  [loginForm, signupForm, confirmForm].forEach(f => { f.hidden = f !== form; });
  document.querySelectorAll(".tab").forEach(t => {
    t.classList.toggle("active", t.dataset.tab + "Form" === form.id);
  });
  authMsg.textContent = "";
}

document.querySelectorAll(".tab").forEach(tab => {
  tab.addEventListener("click", () => showForm(document.getElementById(tab.dataset.tab + "Form")));
});

// After the Lambda sends back a user: remember them (and their token) and show their info
function logIn(user, token) {
  saveUser({ ...user, token });
  [loginForm, signupForm, confirmForm].forEach(f => f.reset());
  authMsg.textContent = "";
  render();
}

// Show the "enter your code" form
function showConfirm(email, msg) {
  showForm(confirmForm);
  document.getElementById("confirmEmail").textContent = email;
  if (msg) authMsg.textContent = msg;
}

// 1. Log in: Cognito checks the password, then the Lambda loads the profile
loginForm.addEventListener("submit", async e => {
  e.preventDefault();
  const email = document.getElementById("loginEmail").value.trim().toLowerCase();
  const password = document.getElementById("loginPassword").value;
  authMsg.textContent = "Logging in..."; // the database can take a few seconds to wake up
  try {
    const token = await getToken(email, password);
    logIn(await accountApi({ action: "login", token }), token);
  } catch (err) {
    if (err.code === "UserNotConfirmedException") {
      // made an account but never typed the code in
      pending = { email, password };
      await cognito("ResendConfirmationCode", { Username: email }).catch(() => {});
      showConfirm(email, "Confirm your email first, we just sent you a new code.");
    } else if (err.code === "NotAuthorizedException" || err.code === "UserNotFoundException") {
      authMsg.textContent = "Wrong email or password";
    } else {
      authMsg.textContent = err.message;
    }
  }
});

// 2. Create account, step 1: make the Cognito user (Cognito emails a code)
signupForm.addEventListener("submit", async e => {
  e.preventDefault();
  pending = {
    name: document.getElementById("signupName").value.trim(),
    email: document.getElementById("signupEmail").value.trim().toLowerCase(),
    home_city: document.getElementById("signupCity").value.trim(),
    password: document.getElementById("signupPassword").value,
  };
  authMsg.textContent = "Creating account...";
  try {
    await cognito("SignUp", {
      Username: pending.email,
      Password: pending.password,
      UserAttributes: [
        { Name: "email", Value: pending.email },
        { Name: "name", Value: pending.name },
      ],
    });
    showConfirm(pending.email);
  } catch (err) {
    // e.g. "Password did not conform with policy: ..." comes straight from Cognito
    authMsg.textContent = err.message;
  }
});

// 2b. Create account, step 2: the code from the email, then add them to the users table
confirmForm.addEventListener("submit", async e => {
  e.preventDefault();
  authMsg.textContent = "Checking code...";
  try {
    // skip this if the code already worked once and only the next part failed
    // (Cognito won't take the same code twice)
    if (!pending.confirmed) {
      await cognito("ConfirmSignUp", {
        Username: pending.email,
        ConfirmationCode: document.getElementById("confirmCode").value.trim(),
      });
      pending.confirmed = true;
    }
    const token = await getToken(pending.email, pending.password);
    const user = await accountApi({
      action: "signup",
      token,
      name: pending.name,          // undefined if they came from the log in form,
      home_city: pending.home_city, // then the Lambda uses the name saved in Cognito
    });
    pending = null;
    logIn(user, token);
  } catch (err) {
    if (err.code === "CodeMismatchException") authMsg.textContent = "That code isn't right";
    else if (err.code === "ExpiredCodeException") authMsg.textContent = "That code expired, click Send a new code";
    else authMsg.textContent = err.message;
  }
});

document.getElementById("resendBtn").addEventListener("click", async () => {
  if (!pending) return;
  try {
    await cognito("ResendConfirmationCode", { Username: pending.email });
    authMsg.textContent = "Sent a new code.";
  } catch (err) {
    authMsg.textContent = err.message;
  }
});

// 3. Log out: forget the user (and the token) and go back to the log in form
document.getElementById("logoutBtn").addEventListener("click", () => {
  saveUser(null);
  showForm(loginForm);
  render();
});

// When the page opens: show the right state
render();
