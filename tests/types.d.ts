declare namespace Tests {
    interface ClientAccount extends Partial<Account> {
        Name: string;
        AccountName: string;
        Password: string;
        Email: string;
    }
}
