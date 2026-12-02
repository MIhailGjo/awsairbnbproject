# awsairbnbproject


https://github.com/user-attachments/assets/339b3b0a-4951-4d0e-b65f-bc72d6aeb556


A small Airbnb-style site built on AWS. You can search an address to see rental info for it, create an account or log in, and reserve properties.

> **Class project / demo only.** Don't store real personal data in it.

## Features

- **Address search:** returns price per night, beds and baths for an address. New addresses are looked up with a real map API ([Photon](https://photon.komoot.io), built on OpenStreetMap). The address details (street, city, state, zip, country, coordinates) are saved, and repeat searches come from the database.
- **Suggestions while typing:** shows up to 5 saved addresses that match what you've typed (in cyan), plus up to 5 real addresses from the map API (in green), with places near Washington, DC listed first.
- **Accounts with passwords (Amazon Cognito):** create an account with a password, confirm it with the code Cognito emails you, then log in with email + password. Cognito stores and checks the passwords; our Lambda only gets a token and asks Cognito who it belongs to. Your profile is loaded from the database.
- **Reservations:** reserve a property from the search results. A property can be reserved by only one user at a time, and you can unreserve it from your profile.

## How it's built
<img width="1568" height="767" alt="image" src="https://github.com/user-attachments/assets/71fb041a-9651-45c2-ac7e-4c817ff9b688" />


- **Frontend:** plain HTML, CSS and JavaScript, with no build step.
- **Login:** an Amazon Cognito user pool. The page calls Cognito's API directly (no library, no build step).
- **Backend:** two Python Lambda functions, each called through its own function URL.
- **Databases:**
  - DynamoDB for properties and the search log, on provisioned capacity sized to stay within the free tier
  - Aurora PostgreSQL for users and reservations, which Lambda reaches with IAM authentication, so no password is stored

## Files

| Path | What it does |
|---|---|
| `index.html` | The page: search bar, results, log in / create account, profile |
| `styles.css` | All styling |
| `searchbar.js` | Search, typing suggestions, showing results |
| `account.js` | Cognito sign up / email code / log in, profile card, reserve / unreserve, log out |
| `lambda/airbnb-search/` | Search Lambda (DynamoDB) |
| `lambda/customerdata/` | Accounts and reservations Lambda (Aurora + DynamoDB) |
| `schema.sql` | Tables in the Aurora database |
| `deploy.sh` | Uploads the site files to the S3 bucket |

## Lambda API

**`airbnb-search`** (GET)

| Request | Response |
|---|---|
| `?address=123 Main St` | `{ formattedAddress, pricePerNight, beds, baths, cached, reserved, ... }` |
| `?suggest=main` | `{ saved: [...], places: [...] }` (at most 5 of each; `saved` = in the database, `places` = from the map API) |

**`customerdata`** (POST, JSON body). Every request needs `token`: the Cognito access token from logging in. Missing or expired tokens get `401`. The user's email always comes from the token, never from the body.

| `action` | Body | Response |
|---|---|---|
| `signup` | `token`, `name`, `home_city` | the new user (or the existing one if the email is already in `users`) |
| `login` | `token` | the user, with their `airbnbs` (reservations) |
| `add_airbnb` | `token`, `address` | updated `airbnbs`; `409 Already reserved` if someone else has it |
| `remove_airbnb` | `token`, `address` | updated `airbnbs` |

## Setup notes

**Cognito user pool** (Cognito console → Create user pool)

| Setting | Value |
|---|---|
| Application type | Single-page application (SPA), so the app client has **no client secret** |
| Sign-in option | Email |
| Required attributes | `email`, `name` |
| Self-registration | on, with email verification (Cognito sends the codes) |
| App client auth flows | `ALLOW_USER_PASSWORD_AUTH` and `ALLOW_REFRESH_TOKEN_AUTH` |

Put the app client ID in `COGNITO_CLIENT_ID` at the top of `account.js`, and the user pool ID (like `us-east-1_AbC123xyz`) in the `customerdata` Lambda's `USER_POOL_ID` environment variable.

**`airbnb-search` Lambda**

| Setting | Value |
|---|---|
| Environment variables | `TABLE_NAME`, `SEARCH_LOG_TABLE`, optional `GOOGLE_API_KEY` |
| Permissions on `airbnb-properties` | `GetItem`, `PutItem`, `UpdateItem`, `Scan` |
| Permissions on `airbnb-search-log` | `PutItem` |

Addresses are looked up with Photon, which is free and needs no key. If `GOOGLE_API_KEY` is set, it uses Google Maps instead. The Lambda needs a 10s timeout to leave time for the map API.

**`customerdata` Lambda**

| Setting | Value |
|---|---|
| Environment variables | `DB_HOST` (Aurora cluster endpoint), `USER_POOL_ID` (Cognito), optional `DB_USER`, `DB_NAME`, `PROPERTIES_TABLE` |
| Permissions | `rds-db:connect` on the database user, plus `GetItem` and `UpdateItem` on `airbnb-properties` (checking a Cognito token with `GetUser` needs no extra permission) |
| Library | needs `pg8000` (see `requirements.txt`), attached as a Lambda layer |
| Timeout | 30s, because Aurora can take about 15s to wake up after pausing |

**Aurora:** run `schema.sql` once to create the tables.

**Website:** the site URLs are set at the top of `searchbar.js` (`SEARCH_URL`) and `account.js` (`ACCOUNT_URL`). Both function URLs need CORS that allows your site's origin, and `customerdata` must also allow POST and the `content-type` header.

**Deploy the site:** run `./deploy.sh`, then start a deploy in Amplify.
