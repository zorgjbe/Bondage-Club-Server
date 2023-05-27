import { io, Socket } from "socket.io-client";
import { generateAccount } from "./fake";
import { withTimeout } from "./helpers";
import { DbClient } from "./db";

const DEFAULT_CLIENT_TIMEOUT = 2000;
const DOCKER_SERVER_URL = "http://localhost:4288";

/**
 * Client error class
 */
export class ClientError extends Error {
	constructor(name: string, message?: string) {
		super(message)
		this.name = name;
	}
}

export interface ClientOptions {
	timeout?: number;
}

export class Client {

	public socket: Socket<ServerToClientEvents, ClientToServerEvents>;
	public account: Tests.ClientAccount;
	private db?: DbClient;
	private timeout = 2000;

	constructor(db?: DbClient, options?: ClientOptions) {
		this.socket = io(DOCKER_SERVER_URL);
		this.timeout = options?.timeout ?? DEFAULT_CLIENT_TIMEOUT;
		// @ts-ignore
		this.account = null;
		this.db = db;
	}

	isConnected() {
		return this.socket.connected;
	}

	connect(): Promise<boolean> {
		return withTimeout(this.timeout, new Promise((resolve) => {
			this.socket.on('connect', () => { resolve(true); });
		}));
	}

	async disconnect() {
		await this.socket.disconnect();
		this.socket.close();
	}

	/**
	 * Generate account data for the client
	 */
	generateAccount(accountData?: Tests.ClientAccount) {
		if (!this.db) {
			throw new Error('Client has no access to database');
		}
		if (this.account) {
			throw new Error('Client already has account data generated');
		}

		do {
			this.account = generateAccount(accountData);
		} while (!this.db.database.collection('Accounts').findOne({ AccountName: this.account.AccountName }));

		return this.account;
	}


	/**
	 * Remove the client's account from the database
	 */
	async cleanupAccount() {
		if (!this.db) {
			throw new Error('Client has no access to database');
		}
		if (!this.account) return;
		await this.db.database.collection('Accounts').deleteOne({ AccountName: this.account.AccountName });
		// @ts-ignore
		this.account = null;
	}

	/**
	 * Create the client's account
	 */
	async createAccount(accountData?: Tests.ClientAccount) {
		if (!this.account) {
			this.generateAccount(accountData);
		}

		return withTimeout(this.timeout, new Promise((resolve, reject) => {
			this.socket.on("CreationResponse", (reply) => {
				if (typeof reply === "string") {
					reject(new ClientError(reply, `Failed to create account ${this.account.AccountName}`));
				} else if (typeof reply !== "object") {
					reject(new ClientError("InvalidResponse", `Unexpected response from server: ${reply}`));
				} else {
					const full = this.account;
					full.MemberNumber = reply.MemberNumber;
					full.ID = reply.OnlineID;
					resolve(reply);
				}
			});

			this.socket.emit("AccountCreate", this.account);
		}));
	}

	loginAccount(accountname: string, password: string) {
		return withTimeout(this.timeout, new Promise((resolve, reject) => {
			this.socket.once("LoginResponse", (reply) => {
				if (reply === "InvalidNamePassword") {
					reject(new ClientError(reply, `Failed to login account ${accountname}`));
				} else {
					resolve(reply);
				}
			});

			this.socket.emit("AccountLogin", { AccountName: accountname, Password: password });
		}));
	}

	/**
	 * Update the account with new data
	 */
	updateAccount(data: Partial<Account>) {
		return withTimeout(this.timeout, new Promise((resolve) => {
			this.socket.emit("AccountUpdate", data)
			resolve(true);
		}));
	}

	/**
	 * Make us friend another client
	 * @param friend The client to friend
	 * @param friendBack Should the friend request be made in reverse
	 */
	async makeFriendWith(friend: Client, friendBack: boolean = true) {
		if (!this.account) {
			throw Error(`Account not created.`);
		}
		if (!friend.account) {
			throw Error(`Account not created.`);
		}
		let friends = this.account.FriendList || [];
		friends.push(friend.account.MemberNumber!);
		this.account.FriendList = friends;

		await this.updateAccount({ FriendList: friends });
		if (friendBack && !friend.account.FriendList?.includes(this.account.MemberNumber!))
			friend.makeFriendWith(this, false);
	}

	/**
	 * Create a chatroom.
	 */
	createChatroom(chatroom: ServerChatRoomCreateData): Promise<void> {
		return withTimeout(this.timeout, new Promise((resolve, reject) => {
			this.socket.once("ChatRoomCreateResponse", (reply) => {
				if (reply === "ChatRoomCreated") {
					resolve(null);
				} else {
					reject(new ClientError(reply, `Failed to create chatroom: ${reply}, ${JSON.stringify(chatroom)}`));
				}
			});

			this.socket.emit("ChatRoomCreate", chatroom);
		}));
	}

	/**
	 * Join a chatroom.
	 */
	async joinChatroom(name: string): Promise<ServerChatRoomSyncMessage> {
		return withTimeout(this.timeout, new Promise((resolve, reject) => {

			this.socket.once("ChatRoomSearchResponse", (reply) => {
				console.log("ChatRoomSearchResponse", reply);
				if (reply === "JoinedRoom") {
					// Good to sync below
				} else {
					reject(new ClientError(reply, `Failed to join chatroom "${name}": ${reply}`));
				}
			});

			this.socket.once("ChatRoomSync", (reply) => {
				resolve(reply);
			});

			this.socket.emit("ChatRoomJoin", { Name: name });
		}));
	}

	/**
	 * Search for chatrooms.
	 */
	searchChatroom(query: Partial<ServerChatRoomSearchRequest>): Promise<ServerChatRoomSearchResultResponse> {
		const defaults: ServerChatRoomSearchRequest = { Query: "", Space: "", FullRooms: true, Language: "", };

		let q : ServerChatRoomSearchRequest = {...defaults, ...query};
		q.Query = q.Query.toUpperCase();

		return withTimeout(this.timeout, new Promise((resolve, _reject) => {
			this.socket.once("ChatRoomSearchResult", (reply) => {
				resolve(reply);
			});

			this.socket.emit("ChatRoomSearch", q);
		}));
	}

}
