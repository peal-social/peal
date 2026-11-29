using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Workspace.Members;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            [
              {
                "apiKeysAtStake": {
                  "removal": 1,
                  "roles": {
                    "admin": 1,
                    "contributor": 1,
                    "editor": 1,
                    "owner": 1,
                    "viewer": 1
                  }
                },
                "email": "email",
                "joinedAt": "2024-01-15T09:30:00.000Z",
                "name": "name",
                "role": "role",
                "twoStepEnabled": true,
                "userId": "userId"
              },
              {
                "apiKeysAtStake": {
                  "removal": 1,
                  "roles": {
                    "admin": 1,
                    "contributor": 1,
                    "editor": 1,
                    "owner": 1,
                    "viewer": 1
                  }
                },
                "email": "email",
                "joinedAt": "2024-01-15T09:30:00.000Z",
                "name": "name",
                "role": "role",
                "twoStepEnabled": true,
                "userId": "userId"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/members")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Members.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            [
              {
                "apiKeysAtStake": {
                  "removal": 1,
                  "roles": {
                    "admin": 0,
                    "contributor": 1,
                    "editor": 0,
                    "owner": 0,
                    "viewer": 1
                  }
                },
                "email": "lea@example.com",
                "joinedAt": "2026-10-14T08:45:00.000Z",
                "name": "Léa Martin",
                "role": "editor",
                "twoStepEnabled": true,
                "userId": "b2d4f6a8-1c3e-4a5b-8d7f-0e2c4a6b8d90"
              }
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/members")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Members.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
