import { Botnet } from "./botnet";
import { Client } from "./client";
import { DbClient } from "./db";
import { sleep } from "./helpers";

describe("server", () => {

	let DB: DbClient;
	let client: Client;
	beforeAll(async () => {
		DB = await DbClient.connectDatabase();

		// Create our main user
		client = new Client(DB);
		await client.createAccount();

		console.log(`logging in ${client.account.AccountName} (${client.account.MemberNumber})`);
	});

	afterAll(async () => {
		if (client.isConnected()) {
			client.disconnect();
		}
		if (!KEEP_PUPPETS) {
			client.cleanupAccount();
		} else {
			console.log(`test account: ${JSON.stringify(client.account.AccountName)}, pw: ${client.account.Password}`);
		}

		await DB.disconnect();
	});

	describe('with no chatrooms running', () => {
		test("doesn't find any rooms", (done) => {
			expect.assertions(2);

			expect(client.isConnected()).toBe(true);

			client.socket.once("ChatRoomSearchResult", (reply) => {
				expect(reply).toStrictEqual([]);
				done();
			});

			client.socket.emit("ChatRoomSearch", { Query: "test" });
		});

		// it("timeouts if the query is too long", (done) => {
		// 	expect.assertions(3);
		//
		// 	expect(client.connected).toBe(true);
		//
		// 	const reply = jest.fn();
		// 	expect(() => {
		// 		withTimeout(3, () => {
		// 			client.on("ChatRoomSearchResult", reply);
		// 		});
		// 		client.emit("ChatRoomSearch", { Query: "testtesttesttesttesttest" });
		// 	}).toThrow();
		//
		// 	expect(reply).not.toHaveBeenCalled();
		// 	done();
		// });
	});

	const PUPPETS = 100;
	const PUPPETS_ROOM_PERCENT = 0.4;
	const KEEP_PUPPETS = false;
	let botnet: Botnet;

	describe(`with chatrooms running`, () => {

		jest.setTimeout(600000);

		async function performQuery(query: Partial<ServerChatRoomSearchRequest>, matching: any[]) {
			console.debug("performQuery:", query);
			let found = await client.searchChatroom(query);

			if (found.length !== matching.length) {
				console.debug("performQuery: found:", found);
				console.debug("performQuery: matching:", matching);
			}
			const cappedLength = Math.min(matching.length, 61);
			expect(found.length).toStrictEqual(cappedLength);

			// expect(found).not.toHaveLength(0);

			return found;
		}

		beforeAll(async () => {
			console.info(`generating ${PUPPETS} puppets, and ${PUPPETS_ROOM_PERCENT * 100}% rooms`);
			botnet = new Botnet(DB, client, PUPPETS, { puppetsPerRoom: PUPPETS_ROOM_PERCENT });

			console.info(`logging in and creating rooms`);
			await botnet.loginPuppets();

			console.info(`done`);

			let count = 0;
			for (const puppet of botnet.puppets) {
				if (Math.random() < 0.5) {
					await client.makeFriendWith(puppet, true);
					count += 1;
				}
			}
			console.info(`adding ${count} random friends`);
		});

		afterAll(async () => {
			if (KEEP_PUPPETS) return;

			console.log('deleting puppet accounts');
			botnet.deletePuppets();
		});

		it("can get a list of rooms", async () => {
			expect(client.isConnected()).toBe(true);

			const roomSpace = "";

			let matching = [...new Set(botnet.puppets.filter(p =>
				p.room?.Space === roomSpace
				&& !p.room?.Private
				&& (!p.room?.Locked || p.room?.Admin.includes(client.account.MemberNumber!))
				&& !p.room.Ban.includes(client.account.MemberNumber!)
			).map(p => p.room?.Name))];

			let query: Partial<ServerChatRoomSearchRequest> = {
				Space: roomSpace,
				// @ts-expect-error just inserting crap so the server logs are easier to read
				Marker: "room-list",
			};

			await performQuery(query, matching);
		});

		it("can find rooms searching by name", async () => {
			expect(client.isConnected()).toBe(true);

			const chosen = botnet.puppets[Math.floor(Math.random() * botnet.puppets.length)];
			let queryStr = chosen.room?.Name.split(' ')[0].toUpperCase() ?? "";

			let matching = [...new Set(botnet.puppets.filter(p =>
				p.room?.Space === chosen.room?.Space
				&& !p.room?.Private
				&& (!p.room?.Locked || p.room.Admin.includes(client.account.MemberNumber!))
				&& !p.room?.Ban.includes(client.account.MemberNumber!)
				&& p.room?.Name.toUpperCase().includes(queryStr)
			).map(p => p.room?.Name))];

			let query : Partial<ServerChatRoomSearchRequest> = {
				Query: queryStr,
				Space: chosen.room?.Space,
				// @ts-expect-error just inserting crap so the server logs are easier to read
				Marker: "by-name",
			};

			await performQuery(query, matching);
		});

		it("can find rooms searching for games", async () => {
			expect(client.isConnected()).toBe(true);

			const chosen = botnet.puppets.find(p => p.room?.Game !== "")!;

			expect(chosen).not.toBeNull();

			let matching = [...new Set(botnet.puppets.filter(p =>
				p.room?.Space === chosen.room?.Space
				&& !p.room?.Private
				&& (!p.room?.Locked || p.room?.Admin.includes(client.account.MemberNumber!))
				&& !p.room?.Ban.includes(client.account.MemberNumber!)
				&& p.room?.Game === chosen.room?.Game
			).map(p => p.room?.Name))];
			console.log('matching: ', matching);

			let query = {
				Game: chosen.room?.Game,
				Space: chosen.room?.Space,
				Marker: "by-game",
			};

			await performQuery(query, matching);
		});

		it("can find private rooms searching for fullname", async () => {
			expect(client.isConnected()).toBe(true);

			const chosen = botnet.puppets.find(p =>
				(!p.room?.Locked || p.room?.Admin.includes(client.account.MemberNumber!))
				&& !p.room?.Ban.includes(client.account.MemberNumber!)
				&& p.room?.Private
			)!;

			expect(chosen).not.toBeNull();

			let matching = [chosen.room];

			let query = {
				Query: chosen.room?.Name.toUpperCase(),
				Space: chosen.room?.Space,
				Marker: "private",
			};

			await performQuery(query, matching);
		});
	});
});
