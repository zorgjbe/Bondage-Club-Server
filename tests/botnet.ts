import _ from "lodash";
import { Client, ClientError } from "./client";
import { generateChatroom } from "./fake";
import { DbClient } from "./db";

export interface BotnetOptions {
	puppetsPerRoom?: number;
	clientTimeout?: number;
}

class Puppet extends Client {
	public room: ServerChatRoomCreateData | undefined;
	public join: string | undefined;
	public tried: string[];

	constructor(botnet: Botnet, opts?: BotnetOptions) {
		super(botnet.db, { timeout: opts?.clientTimeout });

		this.generateAccount();

		// Randomly select puppets that will create a room
		// Others will join randomly
		if (Math.random() <= (opts?.puppetsPerRoom ?? 0.5) || botnet.puppets.length === 0) {
			this.room = botnet.generateRandomRoom();
		} else {
			this.join = botnet.selectRandomRoom();
		}
		this.tried = [];
	}
}

export class Botnet {
	private _db: DbClient;
	private _master: Client;
	private _puppets: Puppet[];

	constructor(db: DbClient, master: Client, puppetCount: number, opts: BotnetOptions | undefined = undefined) {
		this._db = db;
		this._master = master;
		this._puppets = [];

		this.createBotnet(puppetCount, opts);
	}


	public get db() : DbClient {
		return this._db;
	}

	public get master() : Client {
		return this._master;
	}

	public get puppets() : Puppet[] {
		return this._puppets;
	}

	rooms(all: boolean = false) : ServerChatRoomCreateData[] {
		const rooms = this.puppets.map(p => p.room).filter((r): r is ServerChatRoomCreateData => !!r);
		if (all)
			return rooms;

		return rooms.filter(r =>
			!r.Private
			&& (!r.Locked || r.Admin.includes(this.master.account.MemberNumber!))
			&& !r.Ban.includes(this.master.account.MemberNumber!)
		);
	}

	createBotnet(count: number, opts: BotnetOptions | undefined = undefined) {
		opts = Object.assign({ puppetsPerRoom: 0.5 }, opts);

		while (this.puppets.length < count) {
			let puppet = new Puppet(this, opts);
			this.puppets.push(puppet);
		}
	}

	async loginPuppets() {
		for (const puppet of this.puppets) {
			let created = false;
			do {
				let res = await puppet.createAccount();
				if (!res) {
					console.log(`failed to create account: ${JSON.stringify(puppet.account)}`);
					// Make sure there's no duplicates
					// @ts-ignore
					puppet.account = null;
					puppet.generateAccount();
					continue;
				}

				console.log(`logged in puppet: ${puppet.account.AccountName}`);
				created = true;
			} while (!created);
		}
		console.log(`all puppets logged in`);

		// Create all rooms
		for (const puppet of this.puppets.filter(p => p.room)) {
			do {
				console.log(`room loop`);
				try {
					console.log(`puppet "${puppet.account.AccountName}" is admin of ${puppet.room!.Name}`);
					await puppet.createChatroom(puppet.room!);
					break;
				} catch (e) {
					if (e instanceof ClientError) {
						switch (e.name) {
							case "RoomAlreadyExist":
								console.log(`puppet "${puppet.account.AccountName}" couldn't create ${puppet.room!.Name}: ${e}`);
								puppet.room = this.generateRandomRoom();
								break;

							default:
								throw e;
						}
					} else
						throw e;
				}
			} while (true);
		}

		// Now join all rooms
		for (const puppet of this.puppets.filter(p => p.join)) {
			do {
				console.log(`join loop`);
				try {
					console.log(`puppet "${puppet.account.AccountName}" should join ${puppet.join}`);
					puppet.room = await puppet.joinChatroom(puppet.join!);
					// console.debug(`puppet join:`, puppet.room);
					break;
				} catch (e) {
					console.debug(`puppet throw:`, e);
					if (e instanceof ClientError) {
						switch (e.name) {
							case "RoomFull":
							case "RoomLocked":
							case "CannotFindRoom":
								console.log(`puppet "${puppet.account.AccountName}" failed to join ${puppet.join}: ${e}`);
								try {
									puppet.tried.push(puppet.join!);
									puppet.join = this.selectRandomRoom(puppet);
								} catch (e) {
									if (e === "NoMoreRooms") {
										// We filled all generated rooms, just
										// create a new one
										puppet.join = "";
										puppet.tried = [];
										puppet.room = this.generateRandomRoom();
										continue;

									} else
										throw e;
								}
								break;

							default:
								throw e;
						}
					} else
						throw e;
				}
				break;
			} while (true);
		}
		console.log(`done`);
	}

	async logoutPuppets() {
		for (const puppet of this.puppets) {
			await puppet.disconnect();
		}
	}

	async deletePuppets() {
		for (const puppet of this.puppets) {
			await puppet.disconnect();
			await this._db.database.collection('Accounts').deleteMany({ AccountName: puppet.account.AccountName });
		}
	}

	selectRandomRoom(puppet: Puppet | undefined = undefined) {
		// Grab the list of room names, and filter it by removing nulls
		let rooms = this.puppets.map(p => p.room).filter((r): r is ServerChatRoomCreateData => !!r);
		// Remove duplicates
		rooms = rooms.filter((r, idx, ary) => ary.findIndex(e => e && r.Name === e.Name) === idx);
		// …as well as tried rooms.
		if (puppet?.tried)
			rooms = rooms.filter(r => !puppet.tried.includes(r.Name));
		// console.log(`rooms: ${rooms.map(r => r.Name)}`);
		// Cut out the room list at the puppet's current room, if set
		if (puppet?.join) {
			const cutoff = rooms.findIndex(r => r.Name == puppet.join);
			// console.log(`about to cutoff at ${cutoff}: ${rooms.map(r => r.Name)}`);
			rooms.splice(0, cutoff + 1); //cutoff + 1, rooms.length - (cutoff + 1));
			// console.log(`remaining from "${puppet?.join}": ${rooms.map(r => r.Name)}`);
		}

		if (!rooms.length) {
			throw new Error('NoMoreRooms');
		}

		return _.sample(rooms)!.Name;
	}

	generateRandomRoom() {
		let room: ServerChatRoomCreateData | null = null;
		do {
			let props: Partial<ServerChatRoomCreateData> = {
				Locked: false,
				Game: "",
				Admin: [],
				Ban: [],
				Space: "",
			};

			// if (Math.random() < 0.25)
			// 	props.Space = "Asylum";

			if (Math.random() < 0.4) {
				props.Private = true;
			}

			// Random chance of locked rooms
			if (Math.random() < 0.1) {
				props.Locked = true;
				// For some locked rooms, add us as admin
				if (this.master && Math.random() < 0.3) {
					props.Admin = [this.master.account.MemberNumber!];
				}
			}

			// Choose a random game
			if (Math.random() < 0.30)
				props.Game = _.sample(["GGTS", "LARP", "MagicBattle"]);

			// Ban ourselves from a couple rooms
			if (this.master && Math.random() < 0.2) {
				props.Ban = [this.master.account.MemberNumber!];
			}

			room = generateChatroom(props);
			console.log(`generated random room: ${JSON.stringify(room)}`);
		} while (this.puppets.find(p => p.room && p.room.Space === room!.Space && p.room.Name === room!.Name));

		return room;
	}
}
