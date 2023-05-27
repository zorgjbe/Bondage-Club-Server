import { faker } from "@faker-js/faker";
import _ from "lodash";

export function generateAccount(data?: Tests.ClientAccount): Tests.ClientAccount {
	let firstName = null;
	let lastName = null;
	let name = null;
	let accountName = null;
	do {
		firstName = faker.name.firstName();
		lastName = faker.name.lastName();
		// Remove anything we don't like
		name = `${firstName} ${lastName}`.replace(/[^A-Za-z0-9 ]/g, "");
	} while (name.length > 20);

	do {
		accountName = (faker.word.adjective() + firstName).toUpperCase().replace(/[^a-zA-Z ]/g, "");
	} while (accountName.length > 20);

	const random = {
		Name: name,
		AccountName: accountName,
		Password: faker.internet.password(15, false, /[A-Za-z0-9]/),
		Email: faker.internet.exampleEmail(firstName, lastName),
	};
	return {...random, ...data};
}

export function generateChatroom(data?: Partial<ServerChatRoomCreateData> | ServerChatRoomCreateData): ServerChatRoomCreateData {
	let random: ServerChatRoomData = {
		Name: `${faker.lorem.word(5)} ${faker.lorem.word(5)} ${faker.lorem.word(5)}`,
		Description: faker.hacker.phrase().substring(0, 100),
		Background: "",
		Private: faker.datatype.boolean(),
		Space: _.sample(["", "Asylum"]) as ServerChatRoomSpace,
		Admin: [],
		Ban: [],
		Limit: 10,
		Game: "",
		Locked: false,
		BlockCategory: [],
		Language: _.sample(["EN", "DE", "FR", "ES", "CN", "RU"]) as ServerChatRoomLanguage,
	}
	return {...random, ...data};
}
