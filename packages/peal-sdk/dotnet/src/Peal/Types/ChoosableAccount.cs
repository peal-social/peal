using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An account a sign-in reached, which the member may choose to connect: a Facebook Page, or an Instagram account linked to one.
/// </summary>
[Serializable]
public record ChoosableAccount : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The account's id on the platform. `channels.chooseAccounts` takes it in `accountIds`.
    /// </summary>
    [JsonPropertyName("accountId")]
    public required string AccountId { get; set; }

    /// <summary>
    /// The address of the account's picture, as the platform serves it. Null when there is none.
    /// </summary>
    [JsonPropertyName("avatarUrl")]
    public string? AvatarUrl { get; set; }

    /// <summary>
    /// Whether the workspace has a channel for the account already. Choosing it reconnects that channel.
    /// </summary>
    [JsonPropertyName("connected")]
    public required bool Connected { get; set; }

    /// <summary>
    /// The account's name, when the platform shows one besides the handle. Null otherwise.
    /// </summary>
    [JsonPropertyName("displayName")]
    public string? DisplayName { get; set; }

    /// <summary>
    /// The account's handle on its platform.
    /// </summary>
    [JsonPropertyName("handle")]
    public required string Handle { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
