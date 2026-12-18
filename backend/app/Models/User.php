<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable
{
    use HasApiTokens, HasUuids;

    protected $connection = 'pgsql_auth';

    protected $table = 'users';

    protected $hidden = ['password'];

    protected $guarded = ['*'];

    protected $rememberTokenName = null;

    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'banned_until' => 'datetime',
            'last_sign_in_at' => 'datetime',
        ];
    }
}
